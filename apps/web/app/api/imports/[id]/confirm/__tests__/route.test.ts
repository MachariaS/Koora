import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, queue } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    importRun: { findUnique: vi.fn(), update: vi.fn() },
    fieldMapping: { findMany: vi.fn(), update: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(),
  },
  queue: { add: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => {
  const fields = await vi.importActual<typeof import('@koora/db/src/customFields')>('@koora/db/src/customFields');
  return { ...fields, prisma: db };
});
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {}, TeamError: class extends Error {} }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));

import { POST } from '../route';

const params = { params: Promise.resolve({ id: 'run1' }) };
const post = (mappings: unknown) =>
  new NextRequest('http://localhost/api/imports/run1/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mappings }),
  });

const row = (id: string, sourceField: string, extra: object = {}) => ({
  id,
  dataSourceId: 'ds1',
  sourceField,
  canonicalField: '',
  customLabel: null,
  customType: null,
  sensitiveCategory: null,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.importRun.findUnique.mockResolvedValue({ id: 'run1', dataSourceId: 'ds1', dataSource: { organisationId: 'org1' } });
  // Another column already holds the name, unless a test says otherwise.
  db.fieldMapping.count.mockResolvedValue(1);
  db.fieldMapping.update.mockImplementation((args: unknown) => args);
  db.$transaction.mockImplementation(async (ops: unknown[]) => ops);
});

describe('POST /api/imports/[id]/confirm', () => {
  it('saves core, skipped and custom choices', async () => {
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Name'), row('m2', 'Cost Centre'), row('m3', 'Notes')]);
    const res = await POST(
      post([
        { fieldMappingId: 'm1', canonicalField: 'fullName' },
        { fieldMappingId: 'm2', canonicalField: 'custom:cost_centre', customLabel: 'Cost centre', customType: 'enum' },
        { fieldMappingId: 'm3', canonicalField: null },
      ]),
      params,
    );
    expect(res.status).toBe(200);
    const data = db.fieldMapping.update.mock.calls.map((c) => (c[0] as { data: object }).data);
    expect(data).toEqual([
      { canonicalField: 'fullName', confirmedByUser: true },
      { canonicalField: 'custom:cost_centre', confirmedByUser: true, customLabel: 'Cost centre', customType: 'enum' },
      { canonicalField: '', confirmedByUser: true },
    ]);
    expect(queue.add).toHaveBeenCalledWith('process-import', { importRunId: 'run1' }, {});
  });

  it('only looks up mappings of this import’s data source', async () => {
    db.fieldMapping.findMany.mockResolvedValue([]);
    await POST(post([{ fieldMappingId: 'other-org-mapping', canonicalField: 'email' }]), params);
    expect(db.fieldMapping.findMany.mock.calls[0]![0].where).toMatchObject({ dataSourceId: 'ds1' });
    expect(db.fieldMapping.update).not.toHaveBeenCalled();
  });

  it('refuses to import a sensitive column', async () => {
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Medical Condition', { sensitiveCategory: 'health' })]);
    const res = await POST(post([{ fieldMappingId: 'm1', canonicalField: 'custom:medical_condition' }]), params);
    expect(res.status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses a custom label that names a sensitive category', async () => {
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Col 7')]);
    const res = await POST(
      post([{ fieldMappingId: 'm1', canonicalField: 'custom:col_7', customLabel: 'Religion' }]),
      params,
    );
    expect(res.status).toBe(422);
  });

  it('allows skipping a sensitive column', async () => {
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Medical Condition', { sensitiveCategory: 'health' })]);
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: null }]), params)).status).toBe(200);
  });

  it('refuses a mapping with no column for the name', async () => {
    db.fieldMapping.count.mockResolvedValue(0);
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Interview ID'), row('m2', 'Stage')]);
    const res = await POST(post([{ fieldMappingId: 'm1', canonicalField: 'externalId' }, { fieldMappingId: 'm2', canonicalField: null }]), params);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toContain('Full name');
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses unknown fields, bad keys and clashing keys', async () => {
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'A'), row('m2', 'B')]);
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: 'salary' }]), params)).status).toBe(422);
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: 'custom:Bad Key' }]), params)).status).toBe(422);
    expect(
      (
        await POST(
          post([
            { fieldMappingId: 'm1', canonicalField: 'custom:same' },
            { fieldMappingId: 'm2', canonicalField: 'custom:same' },
          ]),
          params,
        )
      ).status,
    ).toBe(422);
  });

  it('refuses another organisation’s import', async () => {
    db.importRun.findUnique.mockResolvedValue({ id: 'run1', dataSourceId: 'ds9', dataSource: { organisationId: 'org2' } });
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: 'email' }]), params)).status).toBe(404);
  });

  it('refuses an import whose file was deleted (F3.9)', async () => {
    db.importRun.findUnique.mockResolvedValue({
      id: 'run1',
      dataSourceId: 'ds1',
      metadata: { fileKey: 'f.csv', fileDeletedAt: '2026-11-01T03:20:00Z' },
      dataSource: { organisationId: 'org1' },
    });
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: 'email' }]), params)).status).toBe(409);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('importing as people drops an earlier dataset choice (F3.2)', async () => {
    db.importRun.findUnique.mockResolvedValue({
      id: 'run1',
      dataSourceId: 'ds1',
      metadata: { fileKey: 'f.csv', datasetTarget: { datasetId: 'set1', columns: [] } },
      dataSource: { organisationId: 'org1' },
    });
    db.fieldMapping.findMany.mockResolvedValue([row('m1', 'Email')]);
    expect((await POST(post([{ fieldMappingId: 'm1', canonicalField: 'email' }]), params)).status).toBe(200);
    expect(db.importRun.update).toHaveBeenCalledWith({ where: { id: 'run1' }, data: { metadata: { fileKey: 'f.csv' } } });
  });
});
