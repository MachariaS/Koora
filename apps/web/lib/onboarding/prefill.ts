// Website prefill for the sign-up wizard (O1): reads the organisation's public
// home page for its name, logo and a short description, and asks the AI layer
// which industry fits. Only public pages: the address must be https, resolve to
// public IP addresses, answer within a few seconds and stay small.

import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { INDUSTRIES } from '@koora/agent';
import { getAIClient, logPrompt } from '@platform/ai';

const TIMEOUT_MS = 5000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

export interface Prefill {
  name: string | null;
  logoUrl: string | null;
  industry: (typeof INDUSTRIES)[number] | null;
}

export class PrefillError extends Error {}

type Lookup = (host: string) => Promise<{ address: string }[]>;

const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true });

/** True for loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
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

/** Refuses anything but https on the default port to a host with only public addresses. */
export async function assertPublicUrl(raw: string, lookup: Lookup = defaultLookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PrefillError('Enter the full website address, starting with https://');
  }
  if (url.protocol !== 'https:') throw new PrefillError('The website address must start with https://');
  if (url.port && url.port !== '443') throw new PrefillError('That website address is not supported.');
  if (url.username || url.password) throw new PrefillError('That website address is not supported.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) || !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new PrefillError('That website address is not supported.');
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host);
  } catch {
    throw new PrefillError('We could not find that website.');
  }
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new PrefillError('That website address is not supported.');
  }
  return url;
}

/** Fetches a public page, following a few redirects, each one checked again. */
async function fetchPublicPage(start: string, fetchImpl: typeof fetch, lookup: Lookup): Promise<{ url: URL; html: string }> {
  let url = await assertPublicUrl(start, lookup);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchImpl(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'text/html', 'user-agent': 'KooraBot/1.0 (+https://koorahr.me)' },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) break;
      url = await assertPublicUrl(new URL(next, url).toString(), lookup);
      continue;
    }
    if (!res.ok) throw new PrefillError('That website did not answer.');
    if (!(res.headers.get('content-type') ?? '').includes('text/html')) throw new PrefillError('That address is not a web page.');
    return { url, html: await readCapped(res) };
  }
  throw new PrefillError('That website redirects too many times.');
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html: string, key: string): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const name = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name !== key) continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
    if (content) return decodeEntities(content);
  }
  return null;
}

function iconHref(html: string): string | null {
  const links = html.match(/<link\b[^>]*>/gi) ?? [];
  const ranked = ['apple-touch-icon', 'icon', 'shortcut icon'];
  for (const rel of ranked) {
    for (const tag of links) {
      const r = tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
      if (r !== rel) continue;
      const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
      if (href) return decodeEntities(href);
    }
  }
  return null;
}

/** Name, logo and description from a page's HTML. Pure, for tests. */
export function readPage(html: string, base: URL): { name: string | null; logoUrl: string | null; description: string | null } {
  const title = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1];
  const rawName = metaContent(html, 'og:site_name') ?? (title ? decodeEntities(title) : null);
  // "Acme | Home" and "Home - Acme": keep the longest part that isn't a generic word.
  const name =
    rawName
      ?.split(/\s+[|–—-]\s+/)
      .map((p) => p.trim())
      .filter((p) => p && !/^(home|homepage|welcome)$/i.test(p))
      .sort((a, b) => a.length - b.length)[0]
      ?.slice(0, 80) ?? null;

  const image = metaContent(html, 'og:image') ?? iconHref(html);
  let logoUrl: string | null = null;
  if (image) {
    try {
      const abs = new URL(image, base);
      if (abs.protocol === 'https:' && abs.toString().length <= 500) logoUrl = abs.toString();
    } catch {
      logoUrl = null;
    }
  }
  const description = (metaContent(html, 'og:description') ?? metaContent(html, 'description'))?.slice(0, 400) ?? null;
  return { name, logoUrl, description };
}

/** Maps a model answer onto the fixed industry list, or null. */
export function matchIndustry(answer: string | null | undefined): Prefill['industry'] {
  if (!answer) return null;
  const clean = answer.trim().replace(/^["'\s]+|["'.\s]+$/g, '').toLowerCase();
  return INDUSTRIES.find((i) => i.toLowerCase() === clean) ?? null;
}

async function guessIndustry(name: string | null, description: string | null): Promise<Prefill['industry']> {
  if (!description && !name) return null;
  try {
    // A company's public website, not customer data.
    const ai = getAIClient();
    const messages = [
      {
        role: 'system' as const,
        content: `Pick the one industry that best fits the company. Answer with exactly one item from this list and nothing else:\n${INDUSTRIES.join('\n')}`,
      },
      { role: 'user' as const, content: `Company: ${name ?? 'unknown'}\nAbout: ${description ?? 'unknown'}` },
    ];
    logPrompt('onboarding.industry', ai.provider.name, messages);
    const completion = await ai.client.chat.completions.create({ model: ai.provider.defaultModel, max_tokens: 20, messages });
    return matchIndustry(completion.choices[0]?.message?.content);
  } catch (err) {
    console.warn('[onboarding] industry guess failed:', (err as Error).message);
    return null;
  }
}

/** Reads the website and suggests a name, logo and industry. Anything it can't find is null. */
export async function prefillFromWebsite(
  website: string,
  deps: { fetchImpl?: typeof fetch; lookup?: Lookup; industry?: typeof guessIndustry } = {},
): Promise<Prefill> {
  const { url, html } = await fetchPublicPage(website, deps.fetchImpl ?? fetch, deps.lookup ?? defaultLookup);
  const page = readPage(html, url);
  const industry = await (deps.industry ?? guessIndustry)(page.name, page.description);
  return { name: page.name, logoUrl: page.logoUrl, industry };
}
