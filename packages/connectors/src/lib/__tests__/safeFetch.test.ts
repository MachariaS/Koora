import { describe, expect, it } from 'vitest';
import { checkPublicUrl, isPrivateAddress, publicOnlyLookup, safeGet, SafeFetchError, type Resolver } from '../safeFetch';

const resolver = (addresses: string[]): Resolver => (_host, cb) => cb(null, addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

function lookup(resolve: Resolver, options: { all?: boolean } = {}) {
  return new Promise<{ err: Error | null; address: unknown }>((done) => publicOnlyLookup(resolve)('api.example.com', options, (err, address) => done({ err, address })));
}

describe('safe requests', () => {
  it('knows private and reserved addresses', () => {
    for (const a of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
    for (const a of ['8.8.8.8', '104.16.0.1', '2606:4700::1']) expect(isPrivateAddress(a), a).toBe(false);
  });

  it('accepts only https to a named host on the standard port', () => {
    expect(checkPublicUrl('https://api.example.com/v1?x=1').hostname).toBe('api.example.com');
    expect(checkPublicUrl('https://api.example.com:443/v1').hostname).toBe('api.example.com');
    for (const bad of ['ftp://api.example.com', 'http://api.example.com', 'https://10.0.0.1', 'https://[::1]/', 'https://intranet/', 'https://box.local/', 'https://a.example.com:8080/', 'https://user:pw@api.example.com/', 'not a url']) {
      expect(() => checkPublicUrl(bad), bad).toThrow(SafeFetchError);
    }
  });

  it('connects only to the public address it checked', async () => {
    expect(await lookup(resolver(['93.184.216.34']))).toEqual({ err: null, address: '93.184.216.34' });
    expect((await lookup(resolver(['93.184.216.34']), { all: true })).address).toEqual([{ address: '93.184.216.34', family: 4 }]);
  });

  it('refuses a name with any private address', async () => {
    const { err } = await lookup(resolver(['93.184.216.34', '10.0.0.5']));
    expect(err).toBeInstanceOf(SafeFetchError);
    expect((await lookup(resolver([]))).err).toBeInstanceOf(SafeFetchError);
    expect((await lookup((_h, cb) => cb(new Error('ENOTFOUND'), []))).err?.message).toMatch(/could not find/);
  });

  it('never opens a connection to a name that leads to a private network', async () => {
    await expect(safeGet(new URL('https://rebind.example.com/'), {}, { resolve: resolver(['127.0.0.1']) })).rejects.toThrow(/private network/);
  });
});
