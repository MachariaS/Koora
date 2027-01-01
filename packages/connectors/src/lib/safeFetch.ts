import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { isIP } from 'node:net';

/** A request to an address outside Koora's network that could not be made or was refused. */
export class SafeFetchError extends Error {}

/** True for loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a! >= 224
    );
  }
  const v6 = address.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe8') ||
    v6.startsWith('fe9') ||
    v6.startsWith('fea') ||
    v6.startsWith('feb') ||
    v6.startsWith('ff')
  );
}

/**
 * Refuses anything but https on the default port to a named host. Whether the
 * name leads to a public address is checked when connecting, by `publicOnlyLookup`.
 */
export function checkPublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError('Enter the full address, starting with https://');
  }
  if (url.protocol !== 'https:') throw new SafeFetchError('The address must start with https://');
  if ((url.port && url.port !== '443') || url.username || url.password) {
    throw new SafeFetchError('That address is not supported. Use https:// on the standard port, without a user name in it.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) || !host.includes('.') || /\.(local|internal|localhost)\.?$/.test(host)) {
    throw new SafeFetchError('That address is not supported. Use the API’s public name, not an IP address.');
  }
  return url;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type Resolver = (host: string, callback: (err: Error | null, addresses: ResolvedAddress[]) => void) => void;

const defaultResolver: Resolver = (host, callback) =>
  dnsLookup(host, { all: true }, (err, addresses) => callback(err, addresses ?? []));

type LookupCallback = (err: Error | null, address: string | ResolvedAddress[], family?: number) => void;

/**
 * A `lookup` for https.request that refuses a host with any private address.
 * The connection is made to the address checked here, so a name that resolves
 * differently a moment later cannot reach Koora's own network.
 */
export function publicOnlyLookup(resolve: Resolver = defaultResolver) {
  return (hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback): void => {
    resolve(hostname, (err, addresses) => {
      if (err) return callback(new SafeFetchError('Koora could not find that address.'), []);
      if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
        return callback(new SafeFetchError('That address is not supported. It leads to a private network.'), []);
      }
      if (typeof options === 'object' && options?.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

export interface SafeResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface SafeGetOptions {
  timeoutMs?: number;
  maxBytes?: number;
  resolve?: Resolver;
}

const TIMEOUT_MS = 30_000;
export const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

/** One GET to a public https address, as text. See `safeGetBytes`. */
export async function safeGet(url: URL, headers: Record<string, string>, options: SafeGetOptions = {}): Promise<SafeResponse> {
  const res = await safeGetBytes(url, headers, options);
  return { ...res, body: res.body.toString('utf8') };
}

/**
 * One GET to a public https address. Redirects are not followed, the answer is
 * cut off past `maxBytes`, and the whole request has a deadline.
 */
export async function safeGetBytes(url: URL, headers: Record<string, string>, options: SafeGetOptions = {}): Promise<Omit<SafeResponse, 'body'> & { body: Buffer }> {
  const target = checkPublicUrl(url.toString());
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;

  return new Promise((resolve, reject) => {
    const req = https.request(
      target,
      {
        method: 'GET',
        headers: { ...headers, 'accept-encoding': 'identity' },
        // A new connection each time, so every request goes through the check.
        agent: false,
        lookup: publicOnlyLookup(options.resolve) as never,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            req.destroy(new SafeFetchError(`The API’s answer is larger than ${Math.round(maxBytes / 1024 / 1024)} MB. Ask for smaller pages.`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          clearTimeout(timer);
          const flat: Record<string, string | undefined> = {};
          for (const [key, value] of Object.entries(res.headers)) flat[key] = Array.isArray(value) ? value.join(', ') : value;
          resolve({ status: res.statusCode ?? 0, headers: flat, body: Buffer.concat(chunks) });
        });
        res.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      },
    );
    const timer = setTimeout(() => req.destroy(new SafeFetchError('The API took too long to answer.')), timeoutMs);
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(err instanceof SafeFetchError ? err : new SafeFetchError('Koora could not reach the API.'));
    });
    req.end();
  });
}
