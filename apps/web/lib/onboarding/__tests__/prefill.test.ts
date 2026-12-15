import { describe, expect, it, vi } from 'vitest';
import { assertPublicUrl, isPrivateAddress, matchIndustry, prefillFromWebsite, readPage } from '../prefill';

const publicLookup = async () => [{ address: '93.184.216.34' }];

describe('website prefill safety (O1)', () => {
  it('knows private and reserved addresses', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
    for (const a of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) expect(isPrivateAddress(a), a).toBe(false);
  });

  it('accepts only https to public hosts on the default port', async () => {
    await expect(assertPublicUrl('https://acme.example', publicLookup)).resolves.toBeInstanceOf(URL);
    await expect(assertPublicUrl('http://acme.example', publicLookup)).rejects.toThrow(/https/);
    await expect(assertPublicUrl('https://acme.example:8443', publicLookup)).rejects.toThrow();
    await expect(assertPublicUrl('https://127.0.0.1', publicLookup)).rejects.toThrow();
    await expect(assertPublicUrl('https://user:pw@acme.example', publicLookup)).rejects.toThrow();
    await expect(assertPublicUrl('https://localhost', publicLookup)).rejects.toThrow();
    await expect(assertPublicUrl('https://metadata.internal', publicLookup)).rejects.toThrow();
    await expect(
      assertPublicUrl('https://sneaky.example', async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }]),
    ).rejects.toThrow();
    await expect(assertPublicUrl('not a url', publicLookup)).rejects.toThrow();
  });

  it('checks every redirect again, so a public page cannot bounce to a private one', async () => {
    const lookup = async (host: string) => [{ address: host === 'internal.example' ? '10.0.0.5' : '93.184.216.34' }];
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://internal.example/' } }));
    await expect(prefillFromWebsite('https://acme.example', { fetchImpl: fetchImpl as unknown as typeof fetch, lookup, industry: async () => null })).rejects.toThrow(
      /not supported/,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses pages that are not HTML', async () => {
    const fetchImpl = async () => new Response('{}', { headers: { 'content-type': 'application/json' } });
    await expect(
      prefillFromWebsite('https://acme.example', { fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup, industry: async () => null }),
    ).rejects.toThrow(/not a web page/);
  });
});

describe('reading the page (O1)', () => {
  const base = new URL('https://acme.example/');

  it('takes the site name, a logo and a description', () => {
    const html = `<html><head><title>Home | Acme Kenya</title>
      <meta property="og:site_name" content="Acme Kenya &amp; Co">
      <meta property="og:image" content="/img/logo.png">
      <meta name="description" content="We build water pumps.">
      </head></html>`;
    expect(readPage(html, base)).toEqual({
      name: 'Acme Kenya & Co',
      logoUrl: 'https://acme.example/img/logo.png',
      description: 'We build water pumps.',
    });
  });

  it('falls back to the title and the icon, and drops insecure logos', () => {
    expect(readPage('<title>Acme | Home</title><link rel="icon" href="https://cdn.acme.example/i.png">', base)).toMatchObject({
      name: 'Acme',
      logoUrl: 'https://cdn.acme.example/i.png',
    });
    expect(readPage('<title>Acme</title><meta property="og:image" content="http://acme.example/i.png">', base).logoUrl).toBeNull();
    expect(readPage('', base)).toEqual({ name: null, logoUrl: null, description: null });
  });

  it('keeps the industry to the fixed list', () => {
    expect(matchIndustry('Technology')).toBe('Technology');
    expect(matchIndustry(' "healthcare". ')).toBe('Healthcare');
    expect(matchIndustry('Space mining')).toBeNull();
    expect(matchIndustry(undefined)).toBeNull();
  });

  it('puts it together', async () => {
    const fetchImpl = async () =>
      new Response('<title>Acme Kenya</title><meta name="description" content="Pumps">', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const industry = vi.fn(async () => 'Manufacturing' as const);
    const result = await prefillFromWebsite('https://acme.example', { fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup, industry });
    expect(result).toEqual({ name: 'Acme Kenya', logoUrl: null, industry: 'Manufacturing' });
    expect(industry).toHaveBeenCalledWith('Acme Kenya', 'Pumps');
  });
});
