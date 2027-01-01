import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  importRun: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  pipelineRole: { findFirst: vi.fn() },
  application: { findFirst: vi.fn() },
  dataset: { findMany: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
  dimensionLink: { findMany: vi.fn(), createMany: vi.fn() },
  dataSource: { update: vi.fn() },
  $transaction: vi.fn(),
}));
const add = vi.hoisted(() => vi.fn());
const queueState = vi.hoisted(() => ({ down: false }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => ({ add }), queueState));

import { GET, PATCH, POST } from '../route';

const params = { params: Promise.resolve({ id: 'wb1' }) };
const req = (method: string, body?: object) => new NextRequest('http://localhost/api/imports/workbook/wb1', { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const tab = (id: string, metadata: object, over: object = {}) => ({
  id, status: 'MAPPED_PENDING', rowsTotal: 3, rowsProcessed: null, rowsFailed: null, errorLog: null, dataSourceId: `src_${id}`,
  metadata: { workbook: 'wb1', sheet: true, fileName: id, ...metadata },
  dataSource: { name: id, kind: 'GOOGLE_SHEETS', fieldMappings: [] },
  ...over,
});
const visits = () =>
  tab('Visits', {
    columns: ['Clinic', 'Visits'],
    sampleRows: [{ Clinic: 'Karen secret', Visits: 1 }],
    datasetDraft: { name: 'Visits', description: null, timeColumn: null, grain: 'month', columns: [{ sourceField: 'Clinic', key: 'clinic', label: 'Clinic', type: 'string', sensitiveCategory: null }] },
    tabLinks: [{ column: 'Clinic', toRun: 'Costs', toColumn: 'Clinic', matchPercent: 90 }],
  });
const jobs = (columns = ['Job ID', 'Job Title']) => tab('Jobs', { suggestedKind: 'jobs', columns });

beforeEach(() => {
  vi.clearAllMocks();
  queueState.down = false;
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.importRun.findMany.mockResolvedValue([visits(), jobs()]);
  db.importRun.updateMany.mockResolvedValue({ count: 1 });
  db.pipelineRole.findFirst.mockResolvedValue(null);
  db.application.findFirst.mockResolvedValue(null);
  db.dataset.findMany.mockResolvedValue([]);
  db.dataset.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 'set1', ...data }));
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => unknown) => work(db));
  add.mockResolvedValue({ id: 'job1' });
});

describe('/api/imports/workbook/[id] (F4)', () => {
  it('lists the tabs in import order, from this organisation only, without any value from a row', async () => {
    const body = await (await GET(req('GET'), params)).json();
    expect(body.tabs.map((t: { title: string; as: string }) => [t.title, t.as])).toEqual([['Jobs', 'jobs'], ['Visits', 'dataset']]);
    expect(db.importRun.findMany.mock.calls[0]![0].where).toMatchObject({ dataSource: { organisationId: 'org1' } });
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('is for Owners and Admins', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
    for (const res of [await GET(req('GET'), params), await PATCH(req('PATCH', {}), params), await POST(req('POST', {}), params)]) expect(res.status).toBe(403);
  });

  it('queues one job for every tab, each with what it becomes', async () => {
    const res = await POST(req('POST', {}), params);
    expect(await res.json()).toEqual({ ok: true, tabs: 2 });
    expect(add.mock.calls.map((c) => c.slice(0, 2))).toEqual([['import-workbook', { workbookId: 'wb1', organisationId: 'org1', userId: 'u1' }]]);
    const saved = db.importRun.update.mock.calls.map((c) => c[0].data.metadata);
    expect(saved[0]).toMatchObject({ started: true, hiringTarget: { kind: 'jobs', columns: { externalId: 'Job ID', title: 'Job Title' } } });
    expect(saved[1]).toMatchObject({ started: true, datasetTarget: { datasetId: 'set1' } });
  });

  it('imports nothing while a tab needs a decision, until it is left out', async () => {
    db.importRun.findMany.mockResolvedValue([visits(), jobs(['Job ID'])]);
    const res = await POST(req('POST', {}), params);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain('Jobs');
    expect(db.importRun.updateMany).not.toHaveBeenCalled();
    db.importRun.findMany.mockResolvedValue([visits(), { ...jobs(['Job ID']), metadata: { ...jobs(['Job ID']).metadata, plan: { skip: true } } }]);
    expect(await (await POST(req('POST', {}), params)).json()).toEqual({ ok: true, tabs: 1 });
  });

  it('changes what a tab holds, and refuses one that is being imported', async () => {
    expect((await PATCH(req('PATCH', { importRunId: 'Jobs', as: 'dataset' }), params)).status).toBe(200);
    expect(db.importRun.updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: 'Jobs', status: 'MAPPED_PENDING' }, data: { metadata: { plan: { as: 'dataset' } } } });
    expect((await PATCH(req('PATCH', { importRunId: 'elsewhere', as: 'skip' }), params)).status).toBe(404);
    db.importRun.findMany.mockResolvedValue([{ ...jobs(), status: 'PROCESSING' }]);
    expect((await PATCH(req('PATCH', { importRunId: 'Jobs', as: 'skip' }), params)).status).toBe(409);
  });

  it('turns a suggested link off, and no other', async () => {
    const off = (toRun: string) => PATCH(req('PATCH', { importRunId: 'Visits', link: { column: 'Clinic', toRun }, on: false }), params);
    expect((await off('Costs')).status).toBe(200);
    expect(db.importRun.update.mock.calls[0]![0].data.metadata.tabLinks[0]).toMatchObject({ toRun: 'Costs', off: true });
    expect((await off('Jobs')).status).toBe(422);
  });

  it('starts nothing when the import service is down, and can be tried again when it goes down midway (K1)', async () => {
    queueState.down = true;
    expect((await POST(req('POST', {}), params)).status).toBe(503);
    expect(db.$transaction).not.toHaveBeenCalled();

    queueState.down = false;
    const { QueueUnavailableError } = await import('@/lib/queues');
    add.mockRejectedValue(new QueueUnavailableError());
    expect((await POST(req('POST', {}), params)).status).toBe(503);
    expect(db.importRun.updateMany.mock.calls.at(-1)![0]).toMatchObject({ where: { id: { in: ['Jobs', 'Visits'] } }, data: { status: 'FAILED' } });
  });
});
