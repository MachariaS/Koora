import { describe, expect, it } from 'vitest';
import { fetchLogo } from '../logo';
import { checkPublicUrl } from '../safeFetch';

const png = (width: number, height: number) => {
  const file = Buffer.alloc(40);
  file.writeUInt32BE(0x89504e47, 0);
  file.writeUInt32BE(width, 16);
  file.writeUInt32BE(height, 20);
  return file;
};
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]);

/** Answers by address, after the same check a real request makes. */
function site(pages: Record<string, { status?: number; body?: Buffer; to?: string }>) {
  const asked: string[] = [];
  const get = async (url: URL) => {
    checkPublicUrl(url.toString());
    asked.push(url.href);
    const page = pages[url.href];
    if (!page) throw new Error('not reachable');
    return { status: page.status ?? (page.to ? 302 : 200), headers: { location: page.to }, body: page.body ?? Buffer.alloc(0) };
  };
  return { asked, load: (url: string) => fetchLogo(url, get) };
}

describe('fetchLogo', () => {
  it('takes a PNG or a JPG, by what the file is rather than its name', async () => {
    const { load } = site({ 'https://a.example/logo.svg': { body: png(300, 80) }, 'https://a.example/b': { body: JPG }, 'https://a.example/c.png': { body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }, 'https://a.example/d.png': { status: 404, body: JPG } });
    expect(await load('https://a.example/logo.svg')).toEqual(png(300, 80));
    expect(await load('https://a.example/b')).toEqual(JPG);
    expect(await load('https://a.example/c.png')).toBeNull();
    expect(await load('https://a.example/d.png')).toBeNull();
  });

  it('refuses a picture that would fill the memory', async () => {
    expect(await site({ 'https://a.example/big.png': { body: png(30_000, 30_000) } }).load('https://a.example/big.png')).toBeNull();
  });

  it('follows a few redirects, each to a public address only', async () => {
    const { asked, load } = site({
      'https://a.example/logo': { to: '/v2/logo' }, 'https://a.example/v2/logo': { to: 'https://cdn.example/logo.png' }, 'https://cdn.example/logo.png': { body: JPG },
      'https://a.example/inside': { to: 'http://169.254.169.254/latest/meta-data' }, 'https://a.example/loop': { to: '/loop' },
    });
    expect(await load('https://a.example/logo')).toEqual(JPG);
    asked.length = 0;
    expect(await load('https://a.example/inside')).toBeNull();
    expect(asked).toEqual(['https://a.example/inside']);
    asked.length = 0;
    expect(await load('https://a.example/loop')).toBeNull();
    expect(asked).toHaveLength(4);
  });

  it('answers null, never an error, when there is nothing to fetch', async () => {
    for (const bad of ['', 'not a url', 'https://127.0.0.1/logo.png', 'https://gone.example/logo.png']) expect(await site({}).load(bad), bad).toBeNull();
  });
});
