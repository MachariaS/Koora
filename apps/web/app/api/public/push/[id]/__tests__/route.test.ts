import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, queue, storage, sheets } = vi.hoisted(() => ({
  db: {
    dataSource: { findUnique: vi.fn(), update: vi.fn() },
    importRun: { create: vi.fn() },
  },
  queue: { add: vi.fn() },
  storage: { saveImportFile: vi.fn(), deleteImportFile: vi.fn() },
  sheets: { findSheetImport: vi.fn(), nextSyncJob: vi.fn() },
}));

vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/storage', () => ({ ...storage, MAX_PROXIED_BYTES: 4 * 1024 * 1024 }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));
vi.mock('@/lib/sheetSources', () => sheets);

import { hashPushKey } from '@koora/connectors';
import { POST } from '../route';

const KEY = 'kpush_' + 'a'.repeat(43);
const params = { params: Promise.resolve({ id: 'ds1' }) };
const push = (body: unknown, key: string | null = KEY) =>
  POST(
    new NextRequest('http://localhost/api/public/push/ds1', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    }),
    params,
  );
const stored = (extra: object = {}) => ({
  id: 'ds1',
  kind: 'PUSH_API',
  status: 'PENDING',
  organisationId: 'org1',
  credentials: { keyHash: hashPushKey(KEY), keyHint: 'aaaa', ...extra },
});

beforeEach(() => {
  vi.resetAllMocks();
  db.dataSource.findUnique.mockResolvedValue(stored());
  db.importRun.create.mockResolvedValue({ id: 'run1' });
  storage.saveImportFile.mockResolvedValue('file-new');
  storage.deleteImportFile.mockResolvedValue(undefined);
  sheets.findSheetImport.mockResolvedValue(null);
});

describe('POST /api/public/push/[id]', () => {
  it('stores the first push and sends its columns to be mapped', async () => {
    const res = await push({ rows: [{ name: 'Ama', team: { name: 'Sales' } }] });
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ received: 1, status: 'mapping' });
    expect(JSON.parse(storage.saveImportFile.mock.calls[0]![1].toString())).toEqual([{ name: 'Ama', 'team.name': 'Sales' }]);
    expect(db.dataSource.update.mock.calls[0]![0].data.credentials).toMatchObject({ fileKey: 'file-new', rowsReceived: 1, keyHash: hashPushKey(KEY) });
    expect(db.importRun.create.mock.calls[0]![0].data).toMatchObject({ dataSourceId: 'ds1', metadata: { sheet: true } });
    expect(queue.add).toHaveBeenCalledWith('parse-import', { importRunId: 'run1', organisationId: 'org1' }, {});
  });

  it('imports a later push as mapped and deletes the push before it', async () => {
    db.dataSource.findUnique.mockResolvedValue(stored({ fileKey: 'file-old', lastPushAt: new Date(Date.now() - 60_000).toISOString() }));
    sheets.findSheetImport.mockResolvedValue({ importRunId: 'run1', state: 'dataset' });
    sheets.nextSyncJob.mockResolvedValue({ name: 'connector-sync', data: { dataSourceId: 'ds1' } });
    const res = await push([{ id: 1 }, { id: 2 }]);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ received: 2, status: 'importing' });
    expect(storage.deleteImportFile).toHaveBeenCalledWith('file-old');
    expect(sheets.nextSyncJob).toHaveBeenCalledWith({ id: 'ds1', kind: 'PUSH_API', organisationId: 'org1' });
    expect(queue.add).toHaveBeenCalledWith('connector-sync', { dataSourceId: 'ds1' }, {});
    expect(db.importRun.create).not.toHaveBeenCalled();
  });

  it('keeps a push that arrives before the columns are mapped, for the mapping to use', async () => {
    sheets.findSheetImport.mockResolvedValue({ importRunId: 'run1', state: 'pending' });
    sheets.nextSyncJob.mockResolvedValue({ error: 'Map its columns first.' });
    const res = await push([{ id: 1 }]);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ status: 'mapping' });
    expect(storage.saveImportFile).toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('answers a missing key, a wrong key, another kind of source and a removed one alike', async () => {
    expect((await push([{ id: 1 }], null)).status).toBe(401);
    expect((await push([{ id: 1 }], 'kpush_' + 'b'.repeat(43))).status).toBe(401);
    db.dataSource.findUnique.mockResolvedValue({ ...stored(), kind: 'REST_API' });
    expect((await push([{ id: 1 }])).status).toBe(401);
    db.dataSource.findUnique.mockResolvedValue({ ...stored(), status: 'DISCONNECTED' });
    expect((await push([{ id: 1 }])).status).toBe(401);
    db.dataSource.findUnique.mockResolvedValue(null);
    const res = await push([{ id: 1 }]);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'The key is wrong, or this push address no longer exists.' });
    expect(storage.saveImportFile).not.toHaveBeenCalled();
  });

  it('refuses pushes too close together', async () => {
    db.dataSource.findUnique.mockResolvedValue(stored({ lastPushAt: new Date(Date.now() - 2_000).toISOString() }));
    const res = await push([{ id: 1 }]);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(storage.saveImportFile).not.toHaveBeenCalled();
  });

  it('explains a body it cannot use', async () => {
    expect((await push('not json')).status).toBe(400);
    const res = await push({ data: [] });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/list of rows/);
    expect((await push([])).status).toBe(422);
    expect(storage.saveImportFile).not.toHaveBeenCalled();
  });

  it('refuses a push over 4 MB', async () => {
    const res = await push([{ text: 'x'.repeat(4 * 1024 * 1024) }]);
    expect(res.status).toBe(413);
    expect(storage.saveImportFile).not.toHaveBeenCalled();
  });
});
