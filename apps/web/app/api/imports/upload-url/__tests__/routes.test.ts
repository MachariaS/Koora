import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  dataSource: { create: vi.fn() },
  importRun: { create: vi.fn(), findFirst: vi.fn() },
  activationEvent: { createMany: vi.fn() },
}));
const storage = vi.hoisted(() => ({
  direct: true,
  createUploadUrl: vi.fn(),
  importFileSize: vi.fn(),
}));
const queue = vi.hoisted(() => ({ add: vi.fn() }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
  recordActivation: vi.fn(),
}));
vi.mock('@koora/storage', async () => {
  const actual = await vi.importActual<typeof import('@koora/storage')>('@koora/storage');
  return {
    ...actual,
    directUploadsAvailable: () => storage.direct,
    createUploadUrl: storage.createUploadUrl,
    importFileSize: storage.importFileSize,
  };
});
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));

import { POST as uploadUrl } from '../route';
import { POST as complete } from '../../upload/complete/route';

const MB = 1024 * 1024;
const req = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const ticket = (body: unknown) => uploadUrl(req('/api/imports/upload-url', body));
const finish = (body: unknown) => complete(req('/api/imports/upload/complete', body));

beforeEach(() => {
  vi.clearAllMocks();
  storage.direct = true;
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  storage.createUploadUrl.mockResolvedValue({ key: 'uploads/org1/1-a-team.csv', url: 'https://r2.example/put', expiresInSeconds: 900 });
  storage.importFileSize.mockResolvedValue(20 * MB);
  db.importRun.findFirst.mockResolvedValue(null);
  db.dataSource.create.mockResolvedValue({ id: 'ds1' });
  db.importRun.create.mockResolvedValue({ id: 'run1' });
});

describe('POST /api/imports/upload-url (F3.8)', () => {
  it('signs an upload for a CSV up to 50 MB under the caller’s organisation', async () => {
    const res = await ticket({ fileName: 'team.csv', size: 40 * MB, contentType: 'text/csv' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ direct: true, uploadUrl: 'https://r2.example/put', fileKey: 'uploads/org1/1-a-team.csv', expiresInSeconds: 900 });
    expect(storage.createUploadUrl).toHaveBeenCalledWith('org1', 'team.csv', 40 * MB, 'text/csv');
  });

  it('refuses files over the limit, Excel files over 10 MB, and other file types', async () => {
    expect((await ticket({ fileName: 'team.csv', size: 51 * MB, contentType: 'text/csv' })).status).toBe(422);
    const xlsx = await ticket({
      fileName: 'team.xlsx',
      size: 11 * MB,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    expect(xlsx.status).toBe(422);
    expect((await xlsx.json()).error).toMatch(/Save it as CSV/);
    expect((await ticket({ fileName: 'team.pdf', size: MB, contentType: 'text/csv' })).status).toBe(422);
    expect((await ticket({ fileName: 'team.csv', size: MB, contentType: 'text/html' })).status).toBe(422);
    expect(storage.createUploadUrl).not.toHaveBeenCalled();
  });

  it('sends the browser to the app route without a bucket, within 4 MB', async () => {
    storage.direct = false;
    expect(await (await ticket({ fileName: 'team.csv', size: 3 * MB, contentType: 'text/csv' })).json()).toEqual({ direct: false });
    expect((await ticket({ fileName: 'team.csv', size: 5 * MB, contentType: 'text/csv' })).status).toBe(422);
  });

  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await ticket({ fileName: 'team.csv', size: MB, contentType: 'text/csv' })).status).toBe(403);
  });
});

describe('POST /api/imports/upload/complete (F3.8)', () => {
  it('starts the import of an uploaded file', async () => {
    const res = await finish({ fileKey: 'uploads/org1/1-a-team.csv', fileName: 'team.csv' });
    expect(await res.json()).toEqual({ importRunId: 'run1' });
    expect(db.dataSource.create.mock.calls[0]![0].data).toMatchObject({ organisationId: 'org1', name: 'team.csv', kind: 'CSV' });
    expect(db.importRun.create.mock.calls[0]![0].data.metadata).toEqual({
      fileName: 'team.csv',
      fileSize: 20 * MB,
      fileKey: 'uploads/org1/1-a-team.csv',
      ext: 'csv',
    });
    expect(queue.add).toHaveBeenCalledWith('parse-import', { importRunId: 'run1', fileKey: 'uploads/org1/1-a-team.csv', organisationId: 'org1' }, {});
  });

  it('refuses another organisation’s key without looking at the bucket', async () => {
    const res = await finish({ fileKey: 'uploads/org2/1-a-team.csv', fileName: 'team.csv' });
    expect(res.status).toBe(404);
    expect(storage.importFileSize).not.toHaveBeenCalled();
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses a missing, empty or oversized file', async () => {
    storage.importFileSize.mockResolvedValueOnce(null);
    expect((await finish({ fileKey: 'uploads/org1/1-a-team.csv', fileName: 'team.csv' })).status).toBe(409);
    storage.importFileSize.mockResolvedValueOnce(0);
    expect((await finish({ fileKey: 'uploads/org1/1-a-team.csv', fileName: 'team.csv' })).status).toBe(422);
    storage.importFileSize.mockResolvedValueOnce(12 * MB);
    expect((await finish({ fileKey: 'uploads/org1/1-a-team.xlsx', fileName: 'team.xlsx' })).status).toBe(422);
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('returns the same import when finished twice', async () => {
    db.importRun.findFirst.mockResolvedValue({ id: 'run0' });
    expect(await (await finish({ fileKey: 'uploads/org1/1-a-team.csv', fileName: 'team.csv' })).json()).toEqual({ importRunId: 'run0' });
    expect(db.importRun.findFirst.mock.calls[0]![0].where).toMatchObject({ dataSource: { organisationId: 'org1' } });
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await finish({ fileKey: 'uploads/org1/1-a-team.csv', fileName: 'team.csv' })).status).toBe(403);
  });
});
