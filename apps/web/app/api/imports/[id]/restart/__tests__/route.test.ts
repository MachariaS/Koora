import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, queue, audit } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    importRun: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    fieldMapping: { deleteMany: vi.fn() },
    dataSource: { update: vi.fn() },
    $transaction: vi.fn(),
  },
  queue: { add: vi.fn() },
  audit: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db, recordActivation: vi.fn() }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {}, TeamError: class extends Error {}, canEdit: () => true }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));
vi.mock('@/lib/audit', () => ({ audit }));

import { POST } from '../route';

const call = () => POST(new NextRequest('http://localhost/api/imports/run1/restart', { method: 'POST' }), { params: Promise.resolve({ id: 'run1' }) });
const run = (metadata: object, status = 'FAILED') => ({ id: 'run1', status, dataSourceId: 'ds1', metadata, dataSource: { name: 'Offers' } });

function expectUntouched() {
  expect(db.importRun.updateMany).not.toHaveBeenCalled();
  expect(db.fieldMapping.deleteMany).not.toHaveBeenCalled();
  expect(queue.add).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.importRun.findFirst.mockResolvedValue(run({ sheet: true, fileName: 'Offers' }));
  db.importRun.updateMany.mockResolvedValue({ count: 1 });
  db.importRun.count.mockResolvedValue(0);
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
});

describe('POST /api/imports/[id]/restart', () => {
  it('reads a tab’s columns again with the earlier choices cleared', async () => {
    db.importRun.findFirst.mockResolvedValue(
      run({ sheet: true, fileName: 'Offers', suggestedTarget: 'people', datasetDraft: { name: 'x' }, datasetTarget: { datasetId: 'set1' } }),
    );
    expect((await call()).status).toBe(200);
    const { where, data } = db.importRun.updateMany.mock.calls[0]![0];
    expect(where).toEqual({ id: 'run1', status: 'FAILED' });
    expect(data).toMatchObject({ status: 'QUEUED', rowsFailed: null, errorLog: [], completedAt: null });
    expect(data.metadata).toEqual({ sheet: true, fileName: 'Offers', retryDatasetId: 'set1' });
    expect(db.fieldMapping.deleteMany).toHaveBeenCalledWith({ where: { dataSourceId: 'ds1' } });
    expect(queue.add).toHaveBeenCalledWith('parse-import', { importRunId: 'run1', organisationId: 'org1' }, {});
    expect(audit).toHaveBeenCalledWith(expect.anything(), 'import.restart', { type: 'import', id: 'run1', label: 'Offers' });
  });

  it('reads an uploaded file again', async () => {
    db.importRun.findFirst.mockResolvedValue(run({ fileKey: 'f.csv' }));
    expect((await call()).status).toBe(200);
    expect(queue.add).toHaveBeenCalledWith('parse-import', { importRunId: 'run1', fileKey: 'f.csv', organisationId: 'org1' }, {});
  });

  it('looks only in the caller’s organisation', async () => {
    db.importRun.findFirst.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(db.importRun.findFirst.mock.calls[0]![0].where).toEqual({ id: 'run1', dataSource: { organisationId: 'org1' } });
    expectUntouched();
  });

  it.each([
    ['it has not failed', run({ sheet: true }, 'COMPLETE')],
    ['its file was deleted', run({ fileKey: 'f.csv', fileDeletedAt: '2026-11-01' })],
    ['it was a sync', run({})],
  ])('refuses when %s', async (_why, found) => {
    db.importRun.findFirst.mockResolvedValue(found);
    expect((await call()).status).toBe(409);
    expectUntouched();
  });

  it('keeps the mapping of a source that has imported before', async () => {
    db.importRun.count.mockResolvedValue(1);
    expect((await call()).status).toBe(409);
    expectUntouched();
  });

  it('starts once when pressed twice', async () => {
    db.importRun.updateMany.mockResolvedValue({ count: 0 });
    expect((await call()).status).toBe(409);
    expect(db.fieldMapping.deleteMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('stays failed when the job cannot be queued', async () => {
    queue.add.mockRejectedValue(new Error('redis down'));
    await expect(call()).rejects.toThrow('redis down');
    expect(db.importRun.update.mock.calls[0]![0].data).toMatchObject({ status: 'FAILED' });
  });
});
