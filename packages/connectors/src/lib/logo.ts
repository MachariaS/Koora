import { safeGetBytes } from './safeFetch';

/** The most a logo may weigh. */
const MAX_BYTES = 1024 * 1024;
/** The largest PNG Koora opens, in pixels: a small file can hold a picture that fills the memory. */
const MAX_PIXELS = 4_000_000;
const DEADLINE_MS = 6_000;
const MAX_REDIRECTS = 3;

/** A PNG of a reasonable size, or a JPG: the pictures a PDF can hold. */
function usable(file: Buffer): boolean {
  if (file.length > 24 && file.readUInt32BE(0) === 0x89504e47) return file.readUInt32BE(16) * file.readUInt32BE(20) <= MAX_PIXELS;
  return file.length > 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff;
}

/**
 * The picture at a logo address, for a PDF. The address was typed in by a
 * user, so every step, redirects included, goes through the same checks as an
 * API address. Null when it cannot be used: a report goes out without it.
 */
export async function fetchLogo(url: string, get = safeGetBytes): Promise<Buffer | null> {
  const end = Date.now() + DEADLINE_MS;
  try {
    let target = new URL(url);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await get(target, { accept: 'image/png, image/jpeg' }, { maxBytes: MAX_BYTES, timeoutMs: Math.max(1, end - Date.now()) });
      if (res.status >= 300 && res.status < 400 && res.headers.location) target = new URL(res.headers.location, target);
      else return res.status === 200 && usable(res.body) ? res.body : null;
    }
  } catch {
    // Not reachable, too large or not allowed.
  }
  return null;
}
