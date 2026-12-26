import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  dataSource: { findUnique: vi.fn() },
  importRun: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
  fieldMapping: { count: vi.fn() },
}));
const queue = vi.hoisted(() => ({ add: vi.fn() }));
const mappings = vi.hoisted(() => ({ saveMappingChoices: vi.fn(), currentChoices: vi.fn() }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/connectors', () => ({ googleSheetsConnector: {}, airtableConnector: {}, restApiConnector: {}, isRowSourceKind: (k: string) => ['GOOGLE_SHEETS', 'AIRTABLE', 'REST_API'].includes(k) }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));
vi.mock('@/lib/mappings', async () => ({
  MappingError: (await vi.importActual<typeof import('@/lib/mappings')>('@/lib/mappings')).MappingError,
  ...mappings,
}));

import { POST } from '../route';
import { MappingError } from '@/lib/mappings';

const params = { params: Promise.resolve({ id: 'ds1' }) };
const CHOICES = [{ fieldMappingId: 'fm1', canonicalField: 'department' }];
const PREVIOUS = [{ fieldMappingId: 'fm1', canonicalField: 'location' }];
const post = (body: unknown = { mappings: CHOICES }) =>
  new NextRequest('http://localhost/api/data-sources/ds1/field-mappings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const FILE = { fileName: 'team.csv', fileSize: 120, fileKey: 'org1/team.csv', ext: 'csv' };

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org1', kind: 'CSV' });
  db.importRun.findMany.mockResolvedValue([{ status: 'COMPLETE', metadata: FILE }]);
  db.importRun.create.mockResolvedValue({ id: 'run2' });
  mappings.currentChoices.mockResolvedValue(PREVIOUS);
  mappings.saveMappingChoices.mockResolvedValue(undefined);
});

describe('POST /api/data-sources/[id]/field-mappings — editing a mapping (F3.5)', () => {
  it('saves an upload’s mapping and processes its file again, returning the previous mapping', async () => {
    const res = await POST(post(), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, previous: PREVIOUS, importRunId: 'run2' });
    expect(mappings.saveMappingChoices).toHaveBeenCalledWith('ds1', CHOICES);
    expect(db.importRun.create.mock.calls[0]![0].data).toMatchObject({
      dataSourceId: 'ds1',
      status: 'QUEUED',
      metadata: { ...FILE, remap: true },
    });
    expect(queue.add).toHaveBeenCalledWith('process-import', { importRunId: 'run2' }, {});
  });

  it('syncs a connected source again instead', async () => {
    db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org1', kind: 'GOOGLE_SHEETS' });
    const res = await POST(post(), params);
    expect(await res.json()).toEqual({ ok: true, previous: PREVIOUS });
    expect(db.importRun.create).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith('connector-sync', { dataSourceId: 'ds1' }, {});
  });

  it('refuses a Google Sheets tab that holds other data than people', async () => {
    db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org1', kind: 'GOOGLE_SHEETS' });
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'COMPLETE', metadata: { sheet: true, datasetTarget: { datasetId: 'd1' } } });
    db.fieldMapping.count.mockResolvedValue(0);
    expect((await POST(post(), params)).status).toBe(409);
    expect(mappings.saveMappingChoices).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses while an import of the file is running, with no file or an expired one, or for a dataset import', async () => {
    db.importRun.findMany.mockResolvedValue([{ status: 'PROCESSING', metadata: FILE }]);
    expect((await POST(post(), params)).status).toBe(409);

    db.importRun.findMany.mockResolvedValue([{ status: 'COMPLETE', metadata: {} }]);
    expect((await POST(post(), params)).status).toBe(409);

    db.importRun.findMany.mockResolvedValue([{ status: 'COMPLETE', metadata: { ...FILE, datasetTarget: { datasetId: 'd1' } } }]);
    expect((await POST(post(), params)).status).toBe(409);

    // Deleted by the retention job (F3.9).
    db.importRun.findMany.mockResolvedValue([{ status: 'COMPLETE', metadata: { ...FILE, fileDeletedAt: '2026-11-01T03:20:00Z' } }]);
    const expired = await POST(post(), params);
    expect(expired.status).toBe(409);
    expect((await expired.json()).error).toMatch(/deleted 30 days/);

    expect(mappings.saveMappingChoices).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('reports a bad mapping without reprocessing', async () => {
    mappings.saveMappingChoices.mockRejectedValue(new MappingError('Full name must be mapped.'));
    const res = await POST(post(), params);
    expect(res.status).toBe(422);
    expect(db.importRun.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses another organisation’s source', async () => {
    db.dataSource.findUnique.mockResolvedValue({ id: 'ds1', organisationId: 'org2', kind: 'CSV' });
    expect((await POST(post(), params)).status).toBe(404);
    expect(mappings.saveMappingChoices).not.toHaveBeenCalled();
  });

  it('refuses Members and bad input', async () => {
    expect((await POST(post({ mappings: [] }), params)).status).toBe(422);
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await POST(post(), params)).status).toBe(403);
    expect(mappings.saveMappingChoices).not.toHaveBeenCalled();
  });
});
