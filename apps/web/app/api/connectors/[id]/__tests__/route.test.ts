import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, importFileKeys, deleteImportFile } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dataSource: { findUnique: vi.fn(), delete: vi.fn() },
    pipelineRole: { deleteMany: vi.fn() },
    employee: { deleteMany: vi.fn() },
    datasetRow: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
  },
  importFileKeys: vi.fn(),
  deleteImportFile: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
  importFileKeys,
}));
vi.mock('@koora/storage', () => ({ deleteImportFile }));

import { DELETE } from '../route';

const params = { params: Promise.resolve({ id: 'ds1' }) };
const del = (query = '') => new NextRequest(`http://localhost/api/connectors/ds1${query}`, { method: 'DELETE' });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org1' });
  db.dataSource.delete.mockReturnValue('delete-source');
  db.$transaction.mockResolvedValue([]);
  importFileKeys.mockResolvedValue(['1-a-team.csv', 'uploads/org1/2-b-team.csv']);
  deleteImportFile.mockResolvedValue(undefined);
});

describe('DELETE /api/connectors/[id] (F3.9 files)', () => {
  it('deletes the source’s uploaded files, then the source', async () => {
    expect((await DELETE(del(), params)).status).toBe(200);
    expect(importFileKeys).toHaveBeenCalledWith(db, { dataSourceId: 'ds1' });
    expect(deleteImportFile.mock.calls.map((c) => c[0])).toEqual(['1-a-team.csv', 'uploads/org1/2-b-team.csv']);
    expect(db.$transaction).toHaveBeenCalledWith(['delete-source']);
    expect(deleteImportFile.mock.invocationCallOrder[1]).toBeLessThan(db.$transaction.mock.invocationCallOrder[0]);
  });

  it('keeps the source when a file cannot be deleted', async () => {
    deleteImportFile.mockRejectedValueOnce(new Error('R2 down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await DELETE(del(), params)).status).toBe(502);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('touches nothing of another organisation’s source', async () => {
    db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org2' });
    expect((await DELETE(del(), params)).status).toBe(404);
    expect(importFileKeys).not.toHaveBeenCalled();
    expect(deleteImportFile).not.toHaveBeenCalled();
  });

  it('refuses a Member', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await DELETE(del(), params)).status).toBe(403);
    expect(deleteImportFile).not.toHaveBeenCalled();
  });
});
