import { describe, expect, it, vi } from 'vitest';
import {
  findRowPaths,
  flattenRow,
  linkNext,
  previewRestApi,
  readRestPages,
  RestApiError,
  rowsAt,
  valueAt,
  type RestApiCredentials,
  type RestDeps,
} from '../restApi';
import type { SafeResponse } from '../../lib/safeFetch';

type Handler = (url: URL, headers: Record<string, string>) => Partial<SafeResponse> & { json?: unknown };

function fakeApi(handler: Handler) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const deps: RestDeps = {
    get: vi.fn(async (url: URL, headers: Record<string, string>) => {
      calls.push({ url, headers });
      const { json, ...res } = handler(url, headers);
      return { status: 200, headers: {}, body: json === undefined ? '' : JSON.stringify(json), ...res };
    }),
    wait: vi.fn(async () => {}),
  };
  return { deps, calls };
}

const base: RestApiCredentials = { url: 'https://api.example.com/v1/people', auth: { type: 'none' }, rowsPath: '', pagination: { type: 'none' } };

describe('the answer', () => {
  it('finds a value by a dot path, with list indexes and a leading $', () => {
    const data = { data: { items: [{ a: 1 }] }, results: [{ rows: ['x'] }] };
    expect(valueAt(data, 'data.items')).toEqual([{ a: 1 }]);
    expect(valueAt(data, '$.results[0].rows')).toEqual(['x']);
    expect(valueAt(data, '')).toBe(data);
    expect(valueAt(data, 'data.nothing.here')).toBeUndefined();
  });

  it('suggests where the lists of rows are when the path is wrong', () => {
    const data = { meta: { total: 2 }, data: { employees: [{ id: 1 }] }, tags: ['a'] };
    expect(findRowPaths(data)).toEqual(['data.employees']);
    expect(() => rowsAt(data, 'employees')).toThrow(RestApiError);
    try {
      rowsAt(data, 'employees');
    } catch (err) {
      expect((err as RestApiError).suggestions).toEqual(['data.employees']);
    }
  });

  it('flattens nested fields a few levels deep, and keeps lists whole', () => {
    expect(flattenRow({ id: 1, address: { city: 'Nairobi', geo: { lat: 1, deep: { x: 1 } } }, tags: ['a'] })).toEqual({
      id: 1,
      'address.city': 'Nairobi',
      'address.geo.lat': 1,
      'address.geo.deep': { x: 1 },
      tags: ['a'],
    });
  });

  it('reads the next link from a Link header', () => {
    expect(linkNext('<https://api.example.com/p?page=2>; rel="next", <https://api.example.com/p?page=9>; rel="last"')).toBe('https://api.example.com/p?page=2');
    expect(linkNext('<https://api.example.com/p?page=1>; rel="prev"')).toBeNull();
    expect(linkNext(undefined)).toBeNull();
  });
});

describe('sign-in', () => {
  it('sends a bearer token, basic sign-in or a header key, and a key in the address', async () => {
    const seen: Record<string, string | undefined>[] = [];
    const urls: string[] = [];
    const { deps } = fakeApi((url, headers) => {
      seen.push(headers);
      urls.push(url.href);
      return { json: [{ id: 1 }] };
    });
    await readRestPages({ ...base, auth: { type: 'bearer', token: 't0k' } }, null, deps);
    await readRestPages({ ...base, auth: { type: 'basic', username: 'u', password: 'p' } }, null, deps);
    await readRestPages({ ...base, auth: { type: 'header', name: 'X-API-Key', value: 'k1' } }, null, deps);
    await readRestPages({ ...base, auth: { type: 'query', name: 'api_key', value: 'k2' } }, null, deps);
    expect(seen[0]!.authorization).toBe('Bearer t0k');
    expect(seen[1]!.authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    expect(seen[2]!['X-API-Key']).toBe('k1');
    expect(urls[3]).toBe('https://api.example.com/v1/people?api_key=k2');
  });

  it('says the sign-in was refused without repeating the key', async () => {
    const { deps } = fakeApi(() => ({ status: 401, body: 'nope' }));
    await expect(readRestPages({ ...base, auth: { type: 'query', name: 'api_key', value: 'secret-key' } }, null, deps)).rejects.toThrow(/refused the sign-in \(401\)/);
    await expect(readRestPages({ ...base, auth: { type: 'query', name: 'api_key', value: 'secret-key' } }, null, deps)).rejects.not.toThrow(/secret-key/);
  });
});

describe('pages', () => {
  const people = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `P${i + 1}` }));

  it('reads page numbers until a page is short', async () => {
    const { deps, calls } = fakeApi((url) => {
      const page = Number(url.searchParams.get('page'));
      return { json: { data: people.slice((page - 1) * 2, page * 2) } };
    });
    const rows = await readRestPages({ ...base, rowsPath: 'data', pagination: { type: 'page', param: 'page', start: 1, sizeParam: 'per_page', size: 2 } }, null, deps);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
    expect(calls.map((c) => c.url.searchParams.get('page'))).toEqual(['1', '2', '3']);
    expect(calls[0]!.url.searchParams.get('per_page')).toBe('2');
  });

  it('reads page numbers until a page is empty when the size is not known', async () => {
    const { deps, calls } = fakeApi((url) => {
      const page = Number(url.searchParams.get('page'));
      return { json: people.slice((page - 1) * 2, page * 2) };
    });
    const rows = await readRestPages({ ...base, pagination: { type: 'page', param: 'page', start: 1 } }, null, deps);
    expect(rows).toHaveLength(5);
    expect(calls).toHaveLength(4);
  });

  it('stops when an API ignores the page number and gives the same page again', async () => {
    const { deps, calls } = fakeApi(() => ({ json: people.slice(0, 2) }));
    const rows = await readRestPages({ ...base, pagination: { type: 'page', param: 'page', start: 1 } }, null, deps);
    expect(rows).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it('reads offset and limit', async () => {
    const { deps, calls } = fakeApi((url) => {
      const offset = Number(url.searchParams.get('offset'));
      return { json: { results: people.slice(offset, offset + 2) } };
    });
    const rows = await readRestPages({ ...base, rowsPath: 'results', pagination: { type: 'offset', offsetParam: 'offset', limitParam: 'limit', limit: 2 } }, null, deps);
    expect(rows).toHaveLength(5);
    expect(calls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '2', '4']);
  });

  it('sends a cursor from the answer back', async () => {
    const { deps, calls } = fakeApi((url) => {
      const at = Number(url.searchParams.get('cursor') ?? 0);
      return { json: { items: people.slice(at, at + 2), meta: { next: at + 2 < people.length ? String(at + 2) : null } } };
    });
    const rows = await readRestPages({ ...base, rowsPath: 'items', pagination: { type: 'cursor', param: 'cursor', cursorPath: 'meta.next' } }, null, deps);
    expect(rows).toHaveLength(5);
    expect(calls).toHaveLength(3);
  });

  it('follows next links in the answer or the Link header on the same site', async () => {
    const { deps } = fakeApi((url) => {
      const page = Number(url.searchParams.get('p') ?? 1);
      const next = page < 3 ? `/v1/people?p=${page + 1}` : null;
      return { json: { rows: people.slice((page - 1) * 2, page * 2), links: { next } }, headers: next ? { link: `<https://api.example.com${next}>; rel="next"` } : {} };
    });
    expect(await readRestPages({ ...base, rowsPath: 'rows', pagination: { type: 'next', nextPath: 'links.next' } }, null, deps)).toHaveLength(5);
    expect(await readRestPages({ ...base, rowsPath: 'rows', pagination: { type: 'next' } }, null, deps)).toHaveLength(5);
  });

  it('never follows a next link to another site, which would get the sign-in', async () => {
    const { deps, calls } = fakeApi(() => ({ json: { rows: people, next: 'https://evil.example.net/steal' } }));
    await expect(
      readRestPages({ ...base, auth: { type: 'bearer', token: 't' }, rowsPath: 'rows', pagination: { type: 'next', nextPath: 'next' } }, null, deps),
    ).rejects.toThrow(/another site/);
    expect(calls).toHaveLength(1);
  });

  it('waits when asked to slow down, then goes on', async () => {
    let n = 0;
    const { deps } = fakeApi(() => (n++ === 0 ? { status: 429, headers: { 'retry-after': '2' } } : { json: people }));
    expect(await readRestPages(base, null, deps)).toHaveLength(5);
    expect(deps.wait).toHaveBeenCalledWith(2000);
  });

  it('stops at the first rows when only a few are needed', async () => {
    const { deps } = fakeApi(() => ({ json: people }));
    expect(await readRestPages(base, 3, deps)).toHaveLength(3);
  });
});

describe('checking the settings', () => {
  it('returns the columns and a few rows of the first page', async () => {
    const { deps, calls } = fakeApi(() => ({ json: { data: [{ id: 1, team: { name: 'Ops' }, active: true }, { id: 2, extra: 'x' }] } }));
    const preview = await previewRestApi({ ...base, rowsPath: 'data', pagination: { type: 'page', param: 'page', start: 1 } }, deps);
    expect(preview.columns).toEqual(['id', 'team.name', 'active', 'extra']);
    expect(preview.sampleRows[0]).toEqual({ id: '1', 'team.name': 'Ops', active: 'true' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.searchParams.get('page')).toBe('1');
  });

  it('says when the answer is not JSON or the list is empty', async () => {
    await expect(previewRestApi(base, fakeApi(() => ({ body: '<html>' })).deps)).rejects.toThrow(/did not answer with JSON/);
    await expect(previewRestApi(base, fakeApi(() => ({ json: [] })).deps)).rejects.toThrow(/list of rows is empty/);
  });

  it('refuses addresses that are not public https', async () => {
    const { deps, calls } = fakeApi(() => ({ json: [] }));
    for (const url of ['http://api.example.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://api.example.com:8443/x', 'https://u:p@api.example.com/x', 'https://db.internal/x']) {
      await expect(previewRestApi({ ...base, url }, deps)).rejects.toThrow(RestApiError);
    }
    expect(calls).toHaveLength(0);
  });
});
