import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@prisma/client';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { encryptCredentials } from '../../lib/credentials';
import { airtableConnector, listAirtableBases, listAirtableTables } from '../airtable';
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
function offlineSource(): DataSource {
  return {
    id: 'ds_offline',
    organisationId: 'org_offline',
    credentials: encryptCredentials(CREDS, 'org_offline'),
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

  it('lists bases across pages and the tables of a base', async () => {
    stubFetch([
      [/meta\/bases\?offset=next/, () => jsonResponse({ bases: [{ id: 'app2', name: 'Second', permissionLevel: 'read' }] })],
      [/meta\/bases$/, () => jsonResponse({ bases: [{ id: 'app1', name: 'First', permissionLevel: 'create' }], offset: 'next' })],
      [/meta\/bases\/app1\/tables/, () => jsonResponse({ tables: [{ id: 'tbl1', name: 'People', fields: [] }] })],
    ]);
    expect(await listAirtableBases('pat')).toEqual([{ id: 'app1', name: 'First' }, { id: 'app2', name: 'Second' }]);
    expect(await listAirtableTables('pat', 'app1')).toEqual([{ id: 'tbl1', name: 'People' }]);
  });

  it('throws when metadata calls fail', async () => {
    stubFetch([[/airtable/, () => new Response('denied', { status: 401 })]]);
    await expect(listAirtableBases('pat')).rejects.toThrow('Airtable API error 401: denied');
    await expect(listAirtableTables('pat', 'app1')).rejects.toThrow('Airtable API error 401');
  });

  it('detects columns as the union of fields across sampled records', async () => {
    stubFetch([[/pageSize=20/, () => jsonResponse({ records })]]);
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
