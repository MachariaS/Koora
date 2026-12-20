import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@prisma/client';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { encryptCredentials } from '../../lib/credentials';
import { airtableConnector, listAirtableBases, listAirtableTables, readAirtableRows } from '../airtable';
import { confirmMappings, createSource, jsonResponse, stubFetch } from './helpers';

const CREDS = { apiKey: 'pat_test', baseId: 'appBASE', tableIdOrName: 'Staff List' };

type AirtableRecord = { id: string; fields: Record<string, unknown> };

const records: AirtableRecord[] = [
  {
    id: 'rec1',
    fields: {
      Name: 'Amina Otieno',
      Email: 'amina@example.com',
      Team: ['Engineering'],
      Start: '2025-03-01',
      Headcount: 1,
      Remote: true,
      Photo: [{ filename: 'amina.png' }],
      Manager: { name: 'Lead Person' },
      Meta: { a: 1 },
      Empty: null,
    },
  },
  { id: 'rec2', fields: { Name: 'Brian Kamau', Team: ['Sales', 'Ops'] } },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A DataSource that never touches the database, for code paths that fail before it is used. */
function offlineSource(creds: object = CREDS): DataSource {
  return {
    id: 'ds_offline',
    organisationId: 'org_offline',
    credentials: encryptCredentials(creds, 'org_offline'),
  } as unknown as DataSource;
}

describe('airtable connection checks and metadata', () => {
  it('checks the token against the table, URL-encoding its name', async () => {
    const fetchMock = stubFetch([[/appBASE\/Staff%20List\?pageSize=1/, () => jsonResponse({ records: [] })]]);
    expect(await airtableConnector.connect(CREDS)).toEqual({ success: true, credentials: CREDS });
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer pat_test');
  });

  it('fails the check on an API error or network error', async () => {
    stubFetch([[/airtable/, () => jsonResponse({}, { status: 403 })]]);
    expect(await airtableConnector.connect(CREDS)).toMatchObject({ success: false });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await airtableConnector.testConnection(CREDS)).toBe(false);
  });

  it('checks a token before any table is chosen by listing the tables', async () => {
    const creds = { apiKey: 'pat_test', baseId: 'appBASE' };
    stubFetch([[/meta\/bases\/appBASE\/tables$/, () => jsonResponse({ tables: [{ id: 'tbl1', name: 'People', fields: [] }] })]]);
    expect(await airtableConnector.connect(creds)).toEqual({ success: true, credentials: creds });
    stubFetch([[/tables$/, () => jsonResponse({}, { status: 403 })]]);
    expect(await airtableConnector.connect(creds)).toMatchObject({ success: false });
  });

  it('lists bases across pages and the tables of a base with their fields', async () => {
    stubFetch([
      [/meta\/bases\?offset=next/, () => jsonResponse({ bases: [{ id: 'app2', name: 'Second', permissionLevel: 'read' }] })],
      [/meta\/bases$/, () => jsonResponse({ bases: [{ id: 'app1', name: 'First', permissionLevel: 'create' }], offset: 'next' })],
      [/meta\/bases\/app1\/tables/, () => jsonResponse({ tables: [{ id: 'tbl1', name: 'People', fields: [{ id: 'f1', name: 'Name' }] }] })],
    ]);
    expect(await listAirtableBases('pat')).toEqual([{ id: 'app1', name: 'First' }, { id: 'app2', name: 'Second' }]);
    expect(await listAirtableTables(offlineSource({ apiKey: 'pat', baseId: 'app1' }))).toEqual({ title: 'First', tabs: [{ sheetId: 'tbl1', title: 'People', headers: ['Name'] }] });
  });

  it('throws when metadata calls fail', async () => {
    stubFetch([[/airtable/, () => new Response('denied', { status: 401 })]]);
    await expect(listAirtableBases('pat')).rejects.toThrow('Airtable API error 401: denied');
    await expect(listAirtableTables(offlineSource())).rejects.toThrow('Airtable API error 401');
  });

  it('detects columns from sampled records when the token cannot read the fields', async () => {
    stubFetch([[/meta/, () => jsonResponse({}, { status: 403 })], [/pageSize=20/, () => jsonResponse({ records })]]);
    const result = await airtableConnector.detectColumns!(offlineSource());
    expect(result.columns).toEqual(['Name', 'Email', 'Team', 'Start', 'Headcount', 'Remote', 'Photo', 'Manager', 'Meta', 'Empty']);
    // Typed cells flatten to strings.
    expect(result.sampleRows[0]).toMatchObject({
      Team: 'Engineering', Headcount: '1', Remote: 'true', Photo: 'amina.png', Manager: 'Lead Person', Meta: '{"a":1}', Empty: '',
    });
    expect(result.sampleRows[1]!.Team).toBe('Sales, Ops');
  });

  it('surfaces a detect-columns API error', async () => {
    stubFetch([[/airtable/, () => new Response('gone', { status: 404 })]]);
    await expect(airtableConnector.detectColumns!(offlineSource())).rejects.toThrow('Airtable API error 404: gone');
  });

  it('reports a failed record fetch without touching the database', async () => {
    stubFetch([[/airtable/, () => new Response('server error', { status: 500 })]]);
    expect(await airtableConnector.sync(offlineSource(), prisma)).toEqual({
      rowsSynced: 0,
      rowsFailed: 0,
      errors: ['Failed to fetch records: Airtable API error 500: server error'],
    });
  });

  describe('with the table’s fields', () => {
    const fields = [
      { id: 'f1', name: 'Month', type: 'date' },
      { id: 'f2', name: 'Visits', type: 'number' },
      { id: 'f3', name: 'Clinic', type: 'multipleRecordLinks' },
      { id: 'f4', name: 'Region', type: 'multipleLookupValues', options: { result: { type: 'multipleRecordLinks' } } },
      { id: 'f5', name: 'Beds', type: 'multipleLookupValues', options: { result: { type: 'number' } } },
      { id: 'f6', name: 'Closed', type: 'checkbox' },
      { id: 'f7', name: 'Per bed', type: 'formula' },
      { id: 'f8', name: 'Notes', type: 'multilineText' },
    ];
    const list = [
      { id: 'rec1', fields: { Month: '2026-01-01', Visits: 80, Clinic: ['recK'], Region: ['recN'], Beds: [12], Closed: true, 'Per bed': 6.67 } },
      { id: 'rec2', fields: { Visits: 0, Clinic: ['recK', 'recW'], 'Per bed': { error: '#ERROR!' } } },
      { id: 'rec3', fields: {} },
    ];
    const named = [
      { id: 'rec1', fields: { Clinic: 'Karen', Region: 'Nairobi' } },
      { id: 'rec2', fields: { Clinic: 'Karen, Westlands' } },
      { id: 'rec3', fields: {} },
    ];
    const schema = () => jsonResponse({ tables: [{ id: 'tbl0', name: 'Other', fields: [] }, { id: 'tblV', name: 'Staff List', fields }] });
    const table = () => stubFetch([[/meta/, schema], [/cellFormat=string/, () => jsonResponse({ records: named })], [/pageSize/, () => jsonResponse({ records: list })]]);

    it('reads every column, names for linked records, and plain numbers for a dataset', async () => {
      const fetchMock = table();
      const { columns, rows } = await readAirtableRows(offlineSource(), true);
      expect(columns).toEqual(fields.map((f) => f.name));
      expect(rows).toEqual([
        { Month: '2026-01-01', Visits: 80, Clinic: 'Karen', Region: 'Nairobi', Beds: 12, Closed: true, 'Per bed': 6.67, Notes: null },
        { Month: null, Visits: 0, Clinic: 'Karen, Westlands', Region: null, Beds: null, Closed: false, 'Per bed': null, Notes: null },
      ]);
      // Only the linked columns are read a second time.
      const second = new URL(String(fetchMock.mock.calls.at(-1)![0]));
      expect(second.searchParams.getAll('fields[]')).toEqual(['f3', 'f4']);
      expect(second.searchParams.get('timeZone')).toBe('UTC');
    });

    it('reads people as text, and detects columns that are empty in every sampled row', async () => {
      table();
      expect((await readAirtableRows(offlineSource(), false)).rows[0]).toMatchObject({ Visits: '80', Clinic: 'Karen', Closed: 'true', Notes: '' });
      const detected = await airtableConnector.detectColumns!(offlineSource());
      expect(detected.columns).toContain('Notes');
      expect(detected.sampleRows[0]).toMatchObject({ Clinic: 'Karen' });
    });

    it('refuses to read a dataset when the table is gone or no table is chosen', async () => {
      stubFetch([[/meta/, () => jsonResponse({ tables: [] })], [/pageSize/, () => jsonResponse({ records: list })]]);
      await expect(readAirtableRows(offlineSource(), true)).rejects.toThrow('could not read this table’s fields');
      const fetchMock = stubFetch([]);
      await expect(readAirtableRows(offlineSource({ apiKey: 'p', baseId: 'b' }), true)).rejects.toThrow('Choose which tables to read first');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sits out the rate limit while syncing, but not while listing tables', async () => {
      vi.useFakeTimers();
      try {
        let refusals = 1;
        stubFetch([
          [/meta/, schema],
          [/cellFormat/, () => jsonResponse({ records: named })],
          [/pageSize/, () => (refusals-- > 0 ? jsonResponse({}, { status: 429 }) : jsonResponse({ records: list }))],
        ]);
        const reading = readAirtableRows(offlineSource(), true);
        await vi.advanceTimersByTimeAsync(40_000);
        expect((await reading).rows).toHaveLength(2);
        stubFetch([[/meta/, () => new Response('slow down', { status: 429 })]]);
        await expect(listAirtableTables(offlineSource())).rejects.toThrow('429');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('has nothing to revoke on disconnect', async () => {
    await expect(airtableConnector.disconnect(offlineSource())).resolves.toBeUndefined();
  });
});

describe.skipIf(!hasTestDatabase)('airtable sync', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function source() {
    const ds = await createSource('AIRTABLE', CREDS);
    orgIds.push(ds.organisationId);
    return ds;
  }

  it('refuses to sync before the column mapping is confirmed', async () => {
    const ds = await source();
    stubFetch([[/airtable/, () => jsonResponse({ records })]]);
    const result = await airtableConnector.sync(ds, prisma);
    expect(result.rowsSynced).toBe(0);
    expect(result.errors[0]).toMatch(/No confirmed column mappings/);
  });

  it('reads employment type and status', async () => {
    const ds = await source();
    await confirmMappings(ds.id, { fullName: 'Name', employmentType: 'Type', status: 'State' });
    stubFetch([[/airtable/, () => jsonResponse({ records: [{ id: 'rec9', fields: { Name: 'Amina Otieno', Type: 'Full Time', State: 'Maternity leave' } }] })]]);
    await airtableConnector.sync(ds, prisma);
    expect(await prisma.employee.findFirstOrThrow({ where: { dataSourceId: ds.id } })).toMatchObject({ employmentType: 'FULL_TIME', status: 'ON_LEAVE', metadata: null });
  });

  it('pages through records and upserts employees keyed by record ID', async () => {
    const ds = await source();
    await confirmMappings(ds.id, { fullName: 'Name', email: 'Email', department: 'Team', startDate: 'Start' });

    const page = (list: AirtableRecord[], offset?: string) => () => jsonResponse({ records: list, ...(offset ? { offset } : {}) });
    const pages = (second: AirtableRecord[]) => stubFetch([
      [/meta/, () => jsonResponse({}, { status: 403 })],
      [/offset=p2/, page(second)],
      [/pageSize=100/, page(records, 'p2')],
    ]);

    pages([{ id: 'rec3', fields: { Email: 'no-name@example.com' } }]);
    const first = await airtableConnector.sync(ds, prisma);
    expect(first).toEqual({ rowsSynced: 2, rowsFailed: 1, errors: ['rec3: missing fullName — skipped'] });

    const amina = await prisma.employee.findFirstOrThrow({ where: { dataSourceId: ds.id, externalId: 'rec1' } });
    expect(amina).toMatchObject({ fullName: 'Amina Otieno', email: 'amina@example.com', department: 'Engineering', organisationId: ds.organisationId });
    expect(amina.startDate?.toISOString().slice(0, 10)).toBe('2025-03-01');

    // A second sync with a renamed person updates in place.
    pages([{ id: 'rec2', fields: { Name: 'Brian K. Kamau' } }]);
    await airtableConnector.sync(ds, prisma);
    const employees = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { externalId: 'asc' } });
    expect(employees.map((e) => [e.externalId, e.fullName])).toEqual([['rec1', 'Amina Otieno'], ['rec2', 'Brian K. Kamau']]);
  });

  it('prefers a mapped employee ID over the record ID', async () => {
    const ds = await source();
    await confirmMappings(ds.id, { fullName: 'Name', externalId: 'Staff ID' });
    stubFetch([[/airtable/, () => jsonResponse({ records: [{ id: 'recX', fields: { Name: 'Chao Wei', 'Staff ID': ' EMP-7 ' } }] })]]);

    await airtableConnector.sync(ds, prisma);
    const employee = await prisma.employee.findFirstOrThrow({ where: { dataSourceId: ds.id } });
    expect(employee.externalId).toBe('EMP-7');
  });
});
