import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, queue } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    importRun: { findUnique: vi.fn(), update: vi.fn() },
    dataSource: { update: vi.fn() },
    dataset: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
    dimensionLink: { findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
  },
  queue: { add: vi.fn() },
}));
const queueState = vi.hoisted(() => ({ down: false }));

const authed = vi.hoisted(() => ({ userId: 'clerk_1' as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => authed }));
vi.mock('@koora/db', async () => {
  const fields = await vi.importActual<typeof import('@koora/db/src/customFields')>('@koora/db/src/customFields');
  const datasets = await vi.importActual<typeof import('@koora/db/src/datasets')>('@koora/db/src/datasets');
  const dimensions = await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions');
  return { ...fields, ...datasets, ...dimensions, prisma: db };
});
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue, queueState));

import { POST } from '../route';

const params = { params: Promise.resolve({ id: 'run1' }) };
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/imports/run1/dataset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const COLUMNS = [
  { sourceField: 'Month', label: 'Month', type: 'date', include: true },
  { sourceField: 'Clinic', label: 'Clinic', type: 'enum', include: true },
  { sourceField: 'Visits', label: 'Visits', type: 'number', include: true },
];
const body = (extra: object = {}) => ({ name: 'Clinic visits', timeColumn: 'Month', grain: 'month', columns: COLUMNS, ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  queueState.down = false;
  authed.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  db.importRun.findUnique.mockResolvedValue({
    id: 'run1',
    status: 'MAPPED_PENDING',
    metadata: {
      columns: ['Month', 'Clinic', 'Visits', 'Diagnosis'],
      datasetDraft: { columns: [{ sourceField: 'Visits', key: 'patient_visits' }] },
    },
    dataSource: { id: 'src1', organisationId: 'org1' },
  });
  db.dataset.findMany.mockResolvedValue([]);
  db.dimensionLink.findMany.mockResolvedValue([]);
  db.dataset.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 'set1', ...data }));
});

describe('POST /api/imports/[id]/dataset', () => {
  const withDimensions = (dims: Record<string, string>) =>
    COLUMNS.map((c) => ({ ...c, ...(dims[c.sourceField] ? { dimension: dims[c.sourceField] } : {}) }));

  it('links the columns chosen as shared dimensions (F3.3)', async () => {
    const res = await POST(post(body({ columns: withDimensions({ Month: 'month', Clinic: 'location' }) })), params);
    expect(res.status).toBe(200);
    expect(db.dimensionLink.createMany).toHaveBeenCalledWith({
      data: [
        { organisationId: 'org1', dimension: 'month', fieldKey: 'ds_clinic_visits.attr.month' },
        { organisationId: 'org1', dimension: 'location', fieldKey: 'ds_clinic_visits.attr.clinic' },
      ],
      skipDuplicates: true,
    });
    // Datasets of other organisations are never looked at.
    expect(db.dimensionLink.findMany.mock.calls[0]![0].where.organisationId).toBe('org1');
  });

  it('keeps the dimensions an existing dataset already has', async () => {
    db.dataset.findFirst.mockResolvedValue({ id: 'set9', key: 'ds_visits', name: 'Visits' });
    db.dimensionLink.findMany.mockResolvedValue([{ dimension: 'location' }]);
    await POST(post(body({ datasetId: 'set9', columns: withDimensions({ Month: 'month', Clinic: 'location' }) })), params);
    expect(db.dimensionLink.createMany).toHaveBeenCalledWith({
      data: [{ organisationId: 'org1', dimension: 'month', fieldKey: 'ds_visits.attr.month' }],
      skipDuplicates: true,
    });
  });

  it('refuses a dimension on the wrong type, twice, or unknown', async () => {
    expect((await POST(post(body({ columns: withDimensions({ Visits: 'location' }) })), params)).status).toBe(422);
    expect((await POST(post(body({ columns: withDimensions({ Clinic: 'month' }) })), params)).status).toBe(422);
    const twice = withDimensions({ Month: 'location', Clinic: 'location' }).map((c) => (c.sourceField === 'Month' ? { ...c, type: 'string' } : c));
    const res = await POST(post(body({ timeColumn: null, columns: twice })), params);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe('Choose one column as the location.');
    expect((await POST(post(body({ columns: withDimensions({ Clinic: 'planet' }) })), params)).status).toBe(422);
    expect(db.dimensionLink.createMany).not.toHaveBeenCalled();
  });

  it('creates a dataset, saves the target and queues the import', async () => {
    const res = await POST(post(body()), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, datasetId: 'set1', key: 'ds_clinic_visits' });
    expect(db.dataset.create).toHaveBeenCalledWith({
      data: { organisationId: 'org1', key: 'ds_clinic_visits', name: 'Clinic visits', description: null, timeColumn: 'month', grain: 'month' },
    });
    const meta = db.importRun.update.mock.calls[0]![0].data.metadata;
    expect(meta.datasetTarget).toEqual({
      datasetId: 'set1',
      columns: [
        { sourceField: 'Month', key: 'month', label: 'Month', type: 'date' },
        { sourceField: 'Clinic', key: 'clinic', label: 'Clinic', type: 'enum' },
        { sourceField: 'Visits', key: 'patient_visits', label: 'Visits', type: 'number' },
      ],
    });
    expect(queue.add).toHaveBeenCalledWith('process-import', { importRunId: 'run1' }, {});
  });

  it('saves nothing when the import service cannot be reached (K1)', async () => {
    queueState.down = true;
    const res = await POST(post(body()), params);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/could not reach its import service/);
    expect(db.dataset.create).not.toHaveBeenCalled();
    expect(db.importRun.update).not.toHaveBeenCalled();
    expect(db.dataSource.update).not.toHaveBeenCalled();
  });

  it('removes the new dataset when queueing fails after the check (K1)', async () => {
    queue.add.mockRejectedValueOnce(new (await import('@/lib/queues')).QueueUnavailableError());
    const res = await POST(post(body()), params);
    expect(res.status).toBe(503);
    expect(db.dataset.delete).toHaveBeenCalledWith({ where: { id: 'set1' } });
    // The import keeps the metadata it had before, so a retry starts clean.
    expect(db.importRun.update.mock.calls.at(-1)![0].data.metadata).not.toHaveProperty('datasetTarget');
  });

  it('picks a free key when the organisation already has one', async () => {
    db.dataset.findMany.mockResolvedValue([{ key: 'ds_clinic_visits' }, { key: 'ds_clinic_visits_2' }]);
    const res = await POST(post(body()), params);
    expect((await res.json()).key).toBe('ds_clinic_visits_3');
    expect(db.dataset.findMany.mock.calls[0]![0].where.organisationId).toBe('org1');
  });

  describe('clean-up and links (D3.4)', () => {
    const link = { sourceField: 'Clinic', fieldKey: 'pipelineRole.title' };
    const target = () => db.importRun.update.mock.calls[0]![0].data.metadata.datasetTarget;
    beforeEach(() => {
      db.importRun.findUnique.mockResolvedValue({
        id: 'run1',
        status: 'MAPPED_PENDING',
        metadata: { columns: ['Month', 'Clinic', 'Visits'], datasetDraft: { columns: [], links: [{ ...link, fieldLabel: 'Role', dataset: 'Roles', matchPercent: 90 }] } },
        dataSource: { id: 'src1', organisationId: 'org1' },
      });
    });

    it('keeps the chosen rules that fit the column type', async () => {
      const all = { blanks: true, numbers: true, merge: true };
      const res = await POST(post(body({ columns: COLUMNS.map((c) => ({ ...c, cleanup: all })), rowCleanup: { totals: true } })), params);
      expect(res.status).toBe(200);
      expect(target().columns.map((c: { cleanup: object }) => c.cleanup)).toEqual([{ blanks: true }, { blanks: true, merge: true }, { blanks: true, numbers: true }]);
      expect(target().rowCleanup).toEqual({ totals: true });
      expect((await POST(post(body({ rowCleanup: { everything: true } })), params)).status).toBe(422);
    });

    it('makes only suggested links, and only for a new dataset', async () => {
      expect((await POST(post(body({ links: [link] })), params)).status).toBe(200);
      expect(target()).toMatchObject({ links: [{ key: 'clinic', fieldKey: 'pipelineRole.title' }], confirmedByUserId: 'u1' });
      const made = db.dataset.create.mock.calls.length;
      expect((await POST(post(body({ links: [{ ...link, fieldKey: 'employee.email' }] })), params)).status).toBe(422);
      expect(db.dataset.create).toHaveBeenCalledTimes(made);
      db.importRun.update.mockClear();
      db.dataset.findFirst.mockResolvedValue({ id: 'mine', key: 'ds_mine', name: 'Mine' });
      await POST(post(body({ datasetId: 'mine', links: [link] })), params);
      expect(target().links).toBeUndefined();
    });
  });

  it("adds to an existing dataset only of the user's organisation", async () => {
    db.dataset.findFirst.mockResolvedValue(null);
    const res = await POST(post(body({ datasetId: 'theirs' })), params);
    expect(res.status).toBe(404);
    expect(db.dataset.findFirst).toHaveBeenCalledWith({ where: { id: 'theirs', organisationId: 'org1' } });
    expect(queue.add).not.toHaveBeenCalled();

    db.dataset.findFirst.mockResolvedValue({ id: 'mine', key: 'ds_mine', name: 'Mine' });
    const ok = await POST(post(body({ datasetId: 'mine' })), params);
    expect(await ok.json()).toEqual({ ok: true, datasetId: 'mine', key: 'ds_mine' });
    expect(db.dataset.create).not.toHaveBeenCalled();
  });

  it("returns 404 for another organisation's import", async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org2', role: 'OWNER' });
    expect((await POST(post(body()), params)).status).toBe(404);
    expect(db.dataset.create).not.toHaveBeenCalled();
  });

  it('requires sign-in', async () => {
    authed.userId = null;
    expect((await POST(post(body()), params)).status).toBe(401);
  });

  it('refuses health, religion and biometric columns', async () => {
    const res = await POST(post(body({ columns: [...COLUMNS, { sourceField: 'Diagnosis', label: 'Diagnosis', type: 'string', include: true }] })), params);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain('health');
    expect(db.dataset.create).not.toHaveBeenCalled();
  });

  it('checks columns and the time column', async () => {
    const unknown = await POST(post(body({ columns: [{ sourceField: 'Nope', label: 'Nope', type: 'string', include: true }] })), params);
    expect(unknown.status).toBe(422);
    const notDate = await POST(post(body({ timeColumn: 'Clinic' })), params);
    expect(notDate.status).toBe(422);
    const none = await POST(post(body({ columns: COLUMNS.map((c) => ({ ...c, include: false })) })), params);
    expect(none.status).toBe(422);
    const bad = await POST(post(body({ grain: 'hour' })), params);
    expect(bad.status).toBe(422);
    expect(db.dataset.create).not.toHaveBeenCalled();
  });

  it('refuses an import that has already started', async () => {
    db.importRun.findUnique.mockResolvedValue({ id: 'run1', status: 'PROCESSING', metadata: {}, dataSource: { id: 'src1', organisationId: 'org1' } });
    expect((await POST(post(body()), params)).status).toBe(409);
  });
});
