import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  dataSource: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn() },
  fieldMapping: { deleteMany: vi.fn(), count: vi.fn() },
  importRun: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
}));
const list = vi.hoisted(() => vi.fn());
const add = vi.hoisted(() => vi.fn());
const queueState = vi.hoisted(() => ({ down: false }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
  recordAudit: vi.fn(),
}));
// Credentials are plain objects here; their encryption has its own tests.
vi.mock('@koora/connectors', () => ({
  decryptCredentials: (c: object, org: string) => {
    if (!c) return c;
    if ((c as { org?: string }).org !== org) throw new Error('wrong organisation');
    return { ...c };
  },
  encryptCredentials: (c: object, org: string) => ({ ...c, org }),
  isTableKind: (kind: string) => kind === 'GOOGLE_SHEETS' || kind === 'AIRTABLE',
  isRowSourceKind: (kind: string) => kind === 'GOOGLE_SHEETS' || kind === 'AIRTABLE' || kind === 'REST_API',
  listSourceTables: list,
}));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => ({ add }), queueState));

import { GET, POST } from '../route';
import { POST as SYNC } from '../../../../connectors/[id]/sync/route';

const params = { params: Promise.resolve({ id: 'ds1' }) };
const post = (tabs: unknown, more: object = {}) =>
  new NextRequest('http://localhost/api/data-sources/ds1/tabs', { method: 'POST', body: JSON.stringify({ tabs, ...more }) });
const creds = (over = {}) => ({ spreadsheetId: 's1', refreshToken: 'secret-token', org: 'org1', ...over });
const source = (over = {}) => ({ id: 'ds1', name: 'HR', organisationId: 'org1', kind: 'GOOGLE_SHEETS', credentials: creds(), fieldMappings: [], importRuns: [], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  queueState.down = false;
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.dataSource.findUnique.mockResolvedValue(source());
  db.dataSource.findUniqueOrThrow.mockResolvedValue({ credentials: creds({ refreshToken: 'refreshed' }) });
  db.dataSource.findMany.mockResolvedValue([source()]);
  db.dataSource.update.mockResolvedValue({ id: 'ds1' });
  let n = 1;
  db.dataSource.create.mockImplementation(async () => ({ id: `ds${++n}` }));
  db.importRun.create.mockResolvedValue({ id: 'run1' });
  add.mockResolvedValue({ id: 'job1' });
  list.mockResolvedValue({
    spreadsheetId: 's1',
    title: 'HR 2026',
    tabs: [
      { sheetId: 0, title: 'Staff', headers: ['Full Name', 'Email'] },
      { sheetId: 7, title: 'Visits', headers: ['Month', 'Visits'] },
      { sheetId: 9, title: 'Notes', headers: [] },
    ],
  });
});

describe('GET /api/data-sources/[id]/tabs', () => {
  it('lists tabs, guessing which hold people, without credentials', async () => {
    const res = await GET(new NextRequest('http://localhost'), params);
    const body = await res.json();
    expect(body.tabs).toMatchObject([
      { title: 'Staff', people: true, usedBy: null },
      { title: 'Visits', people: false, usedBy: null },
      { title: 'Notes', people: false, usedBy: null },
    ]);
    expect(JSON.stringify(body)).not.toContain('token');
    expect(db.dataSource.findMany.mock.calls[0]![0].where.organisationId).toBe('org1');
  });

  it('marks tabs already read, counting the first tab of a source set up before tabs could be chosen', async () => {
    db.dataSource.findMany.mockResolvedValue([
      source({ fieldMappings: [{ id: 'm' }] }),
      source({ id: 'ds2', name: 'Visits source', credentials: creds({ sheetId: 7 }) }),
      source({ id: 'ds3', name: 'Elsewhere', credentials: creds({ spreadsheetId: 's2', sheetId: 9 }) }),
    ]);
    const { tabs } = await (await GET(new NextRequest('http://localhost'), params)).json();
    expect(tabs.map((t: { usedBy: string | null }) => t.usedBy)).toEqual(['HR', 'Visits source', null]);
  });

  it('still lists tabs when another source’s sign-in cannot be read', async () => {
    db.dataSource.findMany.mockResolvedValue([
      source({ id: 'old', credentials: null }),
      source({ id: 'bad', credentials: creds({ org: 'lost-key' }) }),
      source({ id: 'ds2', name: 'Visits source', credentials: creds({ sheetId: 7 }) }),
    ]);
    const { tabs } = await (await GET(new NextRequest('http://localhost'), params)).json();
    expect(tabs.map((x: { usedBy: string | null }) => x.usedBy)).toEqual([null, 'Visits source', null]);
  });

  it('refuses another organisation’s source, and other kinds', async () => {
    db.dataSource.findUnique.mockResolvedValue(source({ organisationId: 'org2' }));
    expect((await GET(new NextRequest('http://localhost'), params)).status).toBe(404);
    expect((await POST(post([{ sheetId: 0, as: 'people' }]), params)).status).toBe(404);
    db.dataSource.findUnique.mockResolvedValue(source({ kind: 'GREENHOUSE' }));
    expect((await GET(new NextRequest('http://localhost'), params)).status).toBe(404);
    expect(list).not.toHaveBeenCalled();
  });

  it('says so when Google refuses, without its message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    list.mockRejectedValue(new Error('invalid_grant: internal detail'));
    const res = await GET(new NextRequest('http://localhost'), params);
    expect(res.status).toBe(502);
    expect((await res.json()).error).not.toContain('invalid_grant');
  });
});

describe('POST /api/data-sources/[id]/tabs', () => {
  it('reuses the connected source for the first tab and adds one for each other', async () => {
    const res = await POST(post([{ sheetId: 0, as: 'people' }, { sheetId: 7, as: 'dataset' }]), params);
    expect(await res.json()).toEqual({ people: ['ds1'], datasets: [{ dataSourceId: 'ds2', importRunId: 'run1' }] });
    expect(db.dataSource.update.mock.calls[0]![0].data).toMatchObject({ name: 'HR 2026 – Staff', credentials: { sheetId: 0, refreshToken: 'refreshed' } });
    expect(db.dataSource.create.mock.calls[0]![0].data).toMatchObject({ organisationId: 'org1', kind: 'GOOGLE_SHEETS', name: 'HR 2026 – Visits', credentials: { spreadsheetId: 's1', sheetId: 7 } });
    expect(db.importRun.create.mock.calls[0]![0].data).toMatchObject({ dataSourceId: 'ds2', metadata: { fileName: 'Visits', sheet: true } });
    expect(add.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['detect-columns', { dataSourceId: 'ds1' }],
      ['parse-import', { importRunId: 'run1', organisationId: 'org1' }],
    ]);
  });

  it('reads tabs set up together in one job, people included (F4)', async () => {
    const both = [{ sheetId: 0, as: 'people' }, { sheetId: 7, as: 'dataset' }];
    const body = await (await POST(post(both, { workbook: true }), params)).json();
    expect(body.people).toEqual([]);
    expect(db.importRun.create.mock.calls.map((c) => c[0].data.metadata)).toEqual([
      { fileName: 'Staff', sheet: true, workbook: body.workbook, position: 0, as: 'people' },
      { fileName: 'Visits', sheet: true, workbook: body.workbook, position: 1, as: 'dataset' },
    ]);
    expect(add.mock.calls.map((c) => c.slice(0, 2))).toEqual([['parse-workbook', { workbookId: body.workbook, organisationId: 'org1' }]]);
  });

  it('joins a workbook of this organisation only', async () => {
    db.importRun.count.mockResolvedValue(0);
    expect((await POST(post([{ sheetId: 7, as: 'dataset' }], { workbook: 'theirs' }), params)).status).toBe(404);
    expect(db.importRun.count.mock.calls[0]![0].where.dataSource).toEqual({ organisationId: 'org1' });
    expect(db.importRun.create).not.toHaveBeenCalled();
    db.importRun.count.mockResolvedValue(3);
    await POST(post([{ sheetId: 7, as: 'dataset' }], { workbook: 'ours' }), params);
    expect(db.importRun.create.mock.calls[0]![0].data.metadata).toMatchObject({ workbook: 'ours', position: 3 });
  });

  it('never repoints a source that is already set up', async () => {
    db.dataSource.findMany.mockResolvedValue([source({ fieldMappings: [{ id: 'm' }] })]);
    const res = await POST(post([{ sheetId: 7, as: 'dataset' }]), params);
    expect(res.status).toBe(200);
    expect(db.dataSource.update).not.toHaveBeenCalled();
    expect(db.fieldMapping.deleteMany).not.toHaveBeenCalled();
    expect(db.dataSource.create).toHaveBeenCalledTimes(1);
  });

  it('adds no source when the import service cannot be reached (K1)', async () => {
    queueState.down = true;
    const res = await POST(post([{ sheetId: 0, as: 'people' }]), params);
    expect(res.status).toBe(503);
    expect(db.dataSource.update).not.toHaveBeenCalled();
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses tabs that are taken, gone, without headers, repeated or missing, and changes nothing', async () => {
    db.dataSource.findMany.mockResolvedValue([source({ fieldMappings: [{ id: 'm' }] })]);
    const statuses = [];
    for (const tabs of [
      [{ sheetId: 7, as: 'dataset' }, { sheetId: 0, as: 'people' }],
      [{ sheetId: 99, as: 'people' }],
      [{ sheetId: 9, as: 'dataset' }],
      [{ sheetId: 7, as: 'dataset' }, { sheetId: 7, as: 'people' }],
      [],
      [{ sheetId: 7, as: 'payroll' }],
    ]) statuses.push((await POST(post(tabs), params)).status);
    expect(statuses.slice(0, 3)).toEqual([409, 409, 422]);
    expect(statuses.slice(3).every((s) => s === 400 || s === 422)).toBe(true);
    expect(db.dataSource.create).not.toHaveBeenCalled();
    expect(db.dataSource.update).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });
});

describe('the tables of an Airtable base', () => {
  const base = (over = {}) => source({ kind: 'AIRTABLE', name: 'Airtable', credentials: { apiKey: 'pat-secret', baseId: 'app1', org: 'org1', ...over } });
  beforeEach(() => {
    db.dataSource.findUnique.mockResolvedValue(base());
    db.dataSource.findUniqueOrThrow.mockResolvedValue(base());
    db.dataSource.findMany.mockResolvedValue([base()]);
    list.mockResolvedValue({
      title: 'People Ops',
      tabs: [
        { sheetId: 'tblA', title: 'Staff', headers: ['Name', 'Email'] },
        { sheetId: 'tblB', title: 'Visits', headers: ['Month', 'Visits'] },
        { sheetId: 'tblC', title: 'Costs', headers: ['Month', 'Cost'] },
      ],
    });
  });

  it('counts no table as chosen until one is, and matches one chosen by name or by ID', async () => {
    const usedBy = async () =>
      (await (await GET(new NextRequest('http://localhost'), params)).json()).tabs.map((t: { usedBy: string | null }) => t.usedBy);
    expect(await usedBy()).toEqual([null, null, null]);
    db.dataSource.findMany.mockResolvedValue([
      { ...base({ tableIdOrName: 'Staff' }), name: 'Old' },
      { ...base({ tableIdOrName: 'tblC' }), id: 'ds2', name: 'New' },
      { ...base({ baseId: 'app2', tableIdOrName: 'tblB' }), id: 'ds3', name: 'Elsewhere' },
    ]);
    expect(await usedBy()).toEqual(['Old', null, 'New']);
    expect(db.dataSource.findMany.mock.calls[0]![0].where).toEqual({ organisationId: 'org1', kind: 'AIRTABLE' });
  });

  it('reads each chosen table as its own source with the one token', async () => {
    const res = await POST(post([{ sheetId: 'tblA', as: 'people' }, { sheetId: 'tblB', as: 'dataset' }]), params);
    const body = await res.json();
    expect(body).toEqual({ people: ['ds1'], datasets: [{ dataSourceId: 'ds2', importRunId: 'run1' }] });
    expect(JSON.stringify(body)).not.toContain('pat-secret');
    expect(db.dataSource.update.mock.calls[0]![0].data).toMatchObject({ name: 'People Ops – Staff', credentials: { apiKey: 'pat-secret', tableIdOrName: 'tblA' } });
    expect(db.dataSource.create.mock.calls[0]![0].data).toMatchObject({ organisationId: 'org1', kind: 'AIRTABLE', name: 'People Ops – Visits', credentials: { baseId: 'app1', tableIdOrName: 'tblB' } });
  });

  it('never repoints a source that reads a table, even one not mapped yet', async () => {
    db.dataSource.findMany.mockResolvedValue([base({ tableIdOrName: 'tblA' })]);
    expect((await POST(post([{ sheetId: 'tblB', as: 'dataset' }]), params)).status).toBe(200);
    expect(db.dataSource.update).not.toHaveBeenCalled();
    expect((await POST(post([{ sheetId: 'tblA', as: 'people' }]), params)).status).toBe(409);
  });

  it('asks for a table before a sync, and reads the columns once there is one', async () => {
    const sync = () => SYNC(new NextRequest('http://localhost', { method: 'POST' }), params);
    db.importRun.findFirst.mockResolvedValue(null);
    db.fieldMapping.count.mockResolvedValue(0);
    const res = await sync();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('Choose which tables');
    expect(add).not.toHaveBeenCalled();
    db.dataSource.findUniqueOrThrow.mockResolvedValue(base({ tableIdOrName: 'tblA' }));
    expect(await (await sync()).json()).toMatchObject({ jobName: 'detect-columns' });
  });
});

describe('POST /api/connectors/[id]/sync for a tab of other data', () => {
  const sync = () => SYNC(new NextRequest('http://localhost', { method: 'POST' }), params);

  it('waits for its columns to be mapped', async () => {
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'MAPPED_PENDING', metadata: { sheet: true } });
    db.fieldMapping.count.mockResolvedValue(0);
    expect((await sync()).status).toBe(409);
    expect(add).not.toHaveBeenCalled();
  });

  it('errors at once, changing nothing, when the import service cannot be reached (K1)', async () => {
    queueState.down = true;
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'FAILED', metadata: { sheet: true } });
    const res = await sync();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/nothing was started/);
    expect(db.importRun.update).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it('reads the columns again when that failed', async () => {
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'FAILED', metadata: { sheet: true } });
    db.fieldMapping.count.mockResolvedValue(0);
    expect(await (await sync()).json()).toMatchObject({ jobName: 'parse-import' });
    expect(add.mock.calls[0]!.slice(0, 2)).toEqual(['parse-import', { importRunId: 'run1', organisationId: 'org1' }]);
  });

  it('syncs a mapped dataset without asking for people columns', async () => {
    db.importRun.findFirst.mockResolvedValue({ id: 'run1', status: 'COMPLETE', metadata: { sheet: true, datasetTarget: { datasetId: 'd1' } } });
    db.fieldMapping.count.mockResolvedValue(0);
    expect(await (await sync()).json()).toMatchObject({ jobName: 'connector-sync' });
  });
});
