import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@prisma/client';

const { readImportFile } = vi.hoisted(() => ({ readImportFile: vi.fn() }));
vi.mock('@koora/storage', () => ({ readImportFile }));

import { hashPushKey, MAX_PUSH_ROWS, newPushKey, PushApiError, pushKeyMatches, readPushApiRows, rowsOfPush } from '../pushApi';

const source = (credentials: unknown) => ({ id: 'ds1', organisationId: 'org1', kind: 'PUSH_API', credentials }) as unknown as DataSource;

beforeEach(() => vi.resetAllMocks());

describe('push keys', () => {
  it('makes a long random key and keeps only its hash and last four characters', () => {
    const a = newPushKey();
    const b = newPushKey();
    expect(a.key).toMatch(/^kpush_[A-Za-z0-9_-]{43}$/);
    expect(a.key).not.toBe(b.key);
    expect(a.keyHash).toBe(hashPushKey(a.key));
    expect(a.keyHash).not.toContain(a.key);
    expect(a.keyHint).toBe(a.key.slice(-4));
  });

  it('accepts only the matching key', () => {
    const { key, keyHash } = newPushKey();
    expect(pushKeyMatches(key, keyHash)).toBe(true);
    expect(pushKeyMatches(newPushKey().key, keyHash)).toBe(false);
    expect(pushKeyMatches(key.replace('kpush_', 'other_'), keyHash)).toBe(false);
    expect(pushKeyMatches(key, 'not-a-hash')).toBe(false);
  });
});

describe('rowsOfPush', () => {
  it('takes a list of rows on its own or under "rows", and flattens nested fields', () => {
    expect(rowsOfPush([{ name: 'Ama', team: { name: 'Sales', site: { city: 'Accra' } } }])).toEqual([
      { name: 'Ama', 'team.name': 'Sales', 'team.site.city': 'Accra' },
    ]);
    expect(rowsOfPush({ rows: [{ id: 1 }, { id: 2 }] })).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('refuses anything else, with a reason', () => {
    expect(() => rowsOfPush({ data: [] })).toThrow(/list of rows/);
    expect(() => rowsOfPush('rows')).toThrow(PushApiError);
    expect(() => rowsOfPush([])).toThrow(/no rows/);
    expect(() => rowsOfPush([{ id: 1 }, 'two'])).toThrow(/Row 2 is not an object/);
    expect(() => rowsOfPush([{ id: 1 }, [2]])).toThrow(/Row 2/);
    expect(() => rowsOfPush(Array.from({ length: MAX_PUSH_ROWS + 1 }, () => ({})))).toThrow(/at most/);
  });
});

describe('readPushApiRows', () => {
  it('reads the latest push, with every column in every row', async () => {
    readImportFile.mockResolvedValue(Buffer.from(JSON.stringify([{ id: 1, name: 'Ama' }, { id: 2, active: true }, {}])));
    const table = await readPushApiRows(source({ keyHash: 'h', keyHint: 'abcd', fileKey: 'f1' }), true);
    expect(readImportFile).toHaveBeenCalledWith('f1');
    expect(table).toEqual({
      columns: ['id', 'name', 'active'],
      rows: [
        { id: 1, name: 'Ama', active: null },
        { id: 2, name: null, active: true },
      ],
    });
  });

  it('says so when nothing has been pushed yet', async () => {
    await expect(readPushApiRows(source({ keyHash: 'h', keyHint: 'abcd' }), true)).rejects.toThrow(/Nothing has been pushed/);
    expect(readImportFile).not.toHaveBeenCalled();
  });
});
