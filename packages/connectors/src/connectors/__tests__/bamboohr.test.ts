import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  BAMBOOHR_BLOCKED_FIELDS,
  BAMBOOHR_FIELDS,
  BAMBOOHR_JOB_FIELDS,
  bambooBaseUrl,
  bambooDate,
  bamboohrConnector,
  isBlockedBambooField,
} from '../bamboohr';
import { createSource, jsonResponse, stubFetch } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

const person = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  firstName: `First${id}`,
  lastName: `Last${id}`,
  preferredName: null,
  workEmail: `p${id}@acme.co`,
  department: 'Engineering',
  division: 'Product',
  jobTitle: 'Engineer',
  location: 'Nairobi',
  hireDate: '2024-03-01',
  terminationDate: '0000-00-00',
  status: 'Active',
  employmentHistoryStatus: 'Full-Time',
  supervisorEId: null,
  ...extra,
});

describe('bamboohr fields (F4.4)', () => {
  it('never asks for a blocked or sensitive field', () => {
    for (const f of [...BAMBOOHR_FIELDS, ...BAMBOOHR_JOB_FIELDS]) expect(isBlockedBambooField(f), f).toBe(false);
    for (const f of BAMBOOHR_BLOCKED_FIELDS) expect(isBlockedBambooField(f)).toBe(true);
    expect(isBlockedBambooField('Medical aid')).toBe(true);
  });

  it('builds the gateway URL only from a plain subdomain', () => {
    expect(bambooBaseUrl('acme')).toBe('https://api.bamboohr.com/api/gateway.php/acme/v1');
    expect(() => bambooBaseUrl('acme/../evil')).toThrow();
    expect(() => bambooBaseUrl('evil.com?')).toThrow();
  });

  it('reads BambooHR dates, with 0000-00-00 as empty', () => {
    expect(bambooDate('2024-03-01')?.toISOString()).toBe('2024-03-01T00:00:00.000Z');
    expect(bambooDate('0000-00-00')).toBeNull();
    expect(bambooDate('')).toBeNull();
  });
});

describe('bamboohr connection checks', () => {
  it('sends the API key as the Basic auth username with x as the password', async () => {
    const fetchMock = stubFetch([[/gateway\.php\/acme\/v1\/reports\/custom\?format=JSON/, () => jsonResponse({ employees: [] })]]);
    expect(await bamboohrConnector.connect({ subdomain: 'Acme', apiKey: 'bh_key' })).toEqual({
      success: true,
      credentials: { subdomain: 'acme', apiKey: 'bh_key' },
    });
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('bh_key:x').toString('base64')}`);
    expect(init.method).toBe('POST');
  });

  it('rejects a bad subdomain without calling out, and a key the API refuses', async () => {
    const fetchMock = stubFetch([[/reports/, () => jsonResponse({}, { status: 401 })]]);
    expect(await bamboohrConnector.connect({ subdomain: 'a/b', apiKey: 'k' })).toMatchObject({ success: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await bamboohrConnector.connect({ subdomain: 'acme', apiKey: 'bad' })).toMatchObject({ success: false });
  });
});

describe.skipIf(!hasTestDatabase)('bamboohr sync', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) {
      await prisma.employee.updateMany({ where: { organisationId: id }, data: { managerId: null } });
      await deleteTestOrg(prisma, id);
    }
  });

  async function source() {
    const ds = await createSource('BAMBOOHR', { subdomain: 'acme', apiKey: 'bh_test' });
    orgIds.push(ds.organisationId);
    return ds;
  }

  it('upserts employees with managers and job history, requesting only allowed fields', async () => {
    const ds = await source();
    const fetchMock = stubFetch([
      [
        /reports\/custom/,
        () =>
          jsonResponse({
            fields: [],
            employees: [
              { ...person('1'), ssn: '123-45-6789', payRate: '9000 KES' },
              person('2', { preferredName: 'Wanji', supervisorEId: '1', employmentHistoryStatus: 'Contractor' }),
              person('3', { status: 'Inactive', terminationDate: '2026-06-30', employmentHistoryStatus: 'Part-Time' }),
              person('4', { firstName: '', lastName: '' }),
            ],
          }),
      ],
      [
        /employees\/changed\/tables\/jobInfo\?since=2000-01-01T00%3A00%3A00Z/,
        () =>
          jsonResponse({
            employees: {
              '2': {
                lastChanged: '2026-01-01T00:00:00+00:00',
                rows: [
                  { date: '2025-06-01', jobTitle: 'Senior Engineer', department: 'Engineering', division: 'Product', location: 'Nairobi', reportsTo: 'First1 Last1', salary: '1' },
                  { date: '2024-03-01', jobTitle: 'Engineer', department: 'Engineering', division: 'Product', location: 'Nairobi', reportsTo: 'First1 Last1' },
                ],
              },
            },
          }),
      ],
    ]);

    const result = await bamboohrConnector.sync(ds, prisma);
    expect(result.rowsSynced).toBe(3);
    expect(result.rowsFailed).toBe(1);

    const sent = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { fields: string[] };
    expect(sent.fields).toEqual([...BAMBOOHR_FIELDS]);

    const people = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { externalId: 'asc' } });
    expect(people.map((p) => [p.externalId, p.fullName, p.status, p.employmentType])).toEqual([
      ['1', 'First1 Last1', 'ACTIVE', 'FULL_TIME'],
      ['2', 'Wanji Last2', 'ACTIVE', 'CONTRACTOR'],
      ['3', 'First3 Last3', 'INACTIVE', 'PART_TIME'],
    ]);
    expect(people[0]!.endDate).toBeNull();
    expect(people[2]!.endDate?.toISOString()).toBe('2026-06-30T00:00:00.000Z');
    expect(people[1]!.managerId).toBe(people[0]!.id);
    expect(people[1]!.metadata).toEqual({
      jobHistory: [
        { date: '2024-03-01', jobTitle: 'Engineer', department: 'Engineering', division: 'Product', location: 'Nairobi' },
        { date: '2025-06-01', jobTitle: 'Senior Engineer', department: 'Engineering', division: 'Product', location: 'Nairobi' },
      ],
    });
    // Nothing outside the allowed fields is stored anywhere on the row.
    expect(JSON.stringify(people)).not.toMatch(/123-45-6789|9000 KES|salary/);
  });

  it('updates people on a re-sync instead of duplicating them, and asks for job history since the last sync', async () => {
    const ds = await source();
    stubFetch([
      [/reports\/custom/, () => jsonResponse({ employees: [person('7')] })],
      [/jobInfo/, () => jsonResponse({ employees: {} })],
    ]);
    await bamboohrConnector.sync(ds, prisma);
    const synced = await prisma.dataSource.update({ where: { id: ds.id }, data: { lastSyncedAt: new Date('2026-12-01T10:00:00.000Z') } });

    const fetchMock = stubFetch([
      [/reports\/custom/, () => jsonResponse({ employees: [person('7', { jobTitle: 'Lead' })] })],
      [/jobInfo\?since=2026-12-01T10%3A00%3A00Z/, () => jsonResponse({ employees: {} })],
    ]);
    expect(await bamboohrConnector.sync(synced, prisma)).toEqual({ rowsSynced: 1, rowsFailed: 0, errors: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const people = await prisma.employee.findMany({ where: { dataSourceId: ds.id } });
    expect(people.map((p) => p.jobTitle)).toEqual(['Lead']);
  });

  it('keeps the employees when job history fails, and reports only the status', async () => {
    const ds = await source();
    stubFetch([
      [/reports\/custom/, () => jsonResponse({ employees: [person('9')] })],
      [/jobInfo/, () => new Response('secret echo', { status: 500 })],
    ]);
    const result = await bamboohrConnector.sync(ds, prisma);
    expect(result).toEqual({ rowsSynced: 1, rowsFailed: 0, errors: ['Job history: BambooHR API error 500'] });
  });
});
