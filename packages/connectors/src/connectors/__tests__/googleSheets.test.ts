import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from '@prisma/client';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { decryptCredentials, encryptCredentials } from '../../lib/credentials';
import { googleSheetsConnector, listSpreadsheetTabs, readSheetRows, type GoogleSheetsCredentials } from '../googleSheets';
import { confirmMappings, createSource } from './helpers';

// ── googleapis stand-in ───────────────────────────────────────────────────────

const google = vi.hoisted(() => ({
  tabTitle: "Team's Sheet" as string | undefined,
  title: 'Sample – Employees',
  values: [] as unknown[][] | null,
  /** Several tabs, when a test needs more than the one above. */
  tabs: null as Array<{ sheetId: number; title: string; sheetType?: string }> | null,
  options: [] as Array<string | undefined>,
  refresh: { access_token: 'fresh-token', refresh_token: 'rotated-refresh', expiry_date: 9_999_999_999_999 } as Record<string, unknown>,
  refreshError: null as Error | null,
  getStatus: 200,
  getError: null as Error | null,
  credentialsSet: [] as Array<Record<string, unknown>>,
  ranges: [] as string[],
}));

vi.mock('googleapis', () => {
  class OAuth2 {
    setCredentials(c: Record<string, unknown>) { google.credentialsSet.push(c); }
    generateAuthUrl(opts: { state: string; scope: string[] }) {
      return `https://accounts.google.com/o/oauth2/auth?scope=${opts.scope.join(' ')}&state=${opts.state}`;
    }
    async refreshAccessToken() {
      if (google.refreshError) throw google.refreshError;
      return { credentials: google.refresh };
    }
  }
  const sheets = () => ({
    spreadsheets: {
      async get(params: { fields?: string }) {
        if (google.getError) throw google.getError;
        if (params.fields) {
          if (google.tabs) return { data: { properties: { title: google.title }, sheets: google.tabs.map((properties) => ({ properties })) } };
          return { data: { properties: { title: google.title }, sheets: google.tabTitle ? [{ properties: { title: google.tabTitle } }] : [] } };
        }
        return { status: google.getStatus, data: {} };
      },
      values: {
        async batchGet(params: { ranges: string[] }) {
          google.ranges.push(...params.ranges);
          return { data: { valueRanges: params.ranges.map((range) => (range.startsWith("'Empty") ? { range } : { range, values: [[' Month ', '', 'Visits']] })) } };
        },
        async get(params: { range: string; valueRenderOption?: string }) {
          google.ranges.push(params.range);
          google.options.push(params.valueRenderOption);
          return { data: { values: google.values } };
        },
      },
    },
  });
  return { google: { auth: { OAuth2 }, sheets } };
});

const HOUR = 3_600_000;
const validCreds = (): GoogleSheetsCredentials => ({
  spreadsheetId: 'sheet_123',
  accessToken: 'still-valid',
  refreshToken: 'refresh-1',
  tokenExpiry: Date.now() + HOUR,
});
const expiredCreds = (): GoogleSheetsCredentials => ({ ...validCreds(), accessToken: 'stale', tokenExpiry: Date.now() - HOUR });

beforeEach(() => {
  google.tabs = null;
  google.options = [];
  google.tabTitle = "Team's Sheet";
  google.values = [
    ['Full Name ', 'Email', 'Dept'],
    ['Amina Otieno', 'amina@example.com', 'Engineering'],
    ['', 'blank@example.com', 'Sales'],
    ['Brian Kamau'],
  ];
  google.refresh = { access_token: 'fresh-token', refresh_token: 'rotated-refresh', expiry_date: 9_999_999_999_999 };
  google.refreshError = null;
  google.getStatus = 200;
  google.getError = null;
  google.credentialsSet = [];
  google.ranges = [];
});

function offlineSource(creds: GoogleSheetsCredentials): DataSource {
  return { id: 'ds_offline', organisationId: 'org_offline', credentials: encryptCredentials(creds, 'org_offline') } as unknown as DataSource;
}

describe('google sheets connection flow', () => {
  it('starts OAuth with offline access and the spreadsheet in state', async () => {
    const result = await googleSheetsConnector.connect({ spreadsheetId: 'sheet_123' });
    expect(result.success).toBe(true);
    expect(result.redirectUrl).toContain('spreadsheets.readonly');
    expect(result.redirectUrl).toContain('"spreadsheetId":"sheet_123"');
  });

  it('tests a connection with a valid token, without refreshing', async () => {
    expect(await googleSheetsConnector.testConnection(validCreds())).toBe(true);
    expect(google.credentialsSet).toContainEqual({ access_token: 'still-valid' });
  });

  it('refreshes an expired token before testing, and fails on API errors', async () => {
    expect(await googleSheetsConnector.testConnection(expiredCreds())).toBe(true);
    expect(google.credentialsSet).toContainEqual({ access_token: 'fresh-token' });

    google.getError = new Error('403 forbidden');
    expect(await googleSheetsConnector.testConnection(validCreds())).toBe(false);
  });

  it('reports a failed token refresh', async () => {
    google.refreshError = new Error('invalid_grant');
    expect(await googleSheetsConnector.sync(offlineSource(expiredCreds()), prisma)).toEqual({
      rowsSynced: 0, rowsFailed: 0, errors: ['Token refresh failed: invalid_grant'],
    });
  });

  it('reports a spreadsheet with no tabs', async () => {
    google.tabTitle = undefined;
    expect(await googleSheetsConnector.sync(offlineSource(validCreds()), prisma)).toEqual({
      rowsSynced: 0, rowsFailed: 0, errors: ['Failed to fetch spreadsheet: Spreadsheet has no tabs'],
    });
  });

  it('detects columns from the first tab, quoting its name', async () => {
    const result = await googleSheetsConnector.detectColumns!(offlineSource(validCreds()));
    expect(google.ranges).toEqual(["'Team''s Sheet'"]);
    expect(result.columns).toEqual(['Full Name', 'Email', 'Dept']);
    expect(result.sampleRows).toHaveLength(3);
    expect(result.sampleRows[2]).toEqual({ 'Full Name': 'Brian Kamau', Email: '', Dept: '' });
  });

  it('handles an empty sheet', async () => {
    google.values = null;
    expect(await googleSheetsConnector.detectColumns!(offlineSource(validCreds()))).toEqual({ columns: [], sampleRows: [] });
  });

  it('has nothing to revoke on disconnect', async () => {
    await expect(googleSheetsConnector.disconnect(offlineSource(validCreds()))).resolves.toBeUndefined();
  });
});

describe.skipIf(!hasTestDatabase)('google sheets sync', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function source(creds: GoogleSheetsCredentials) {
    const ds = await createSource('GOOGLE_SHEETS', creds);
    orgIds.push(ds.organisationId);
    await confirmMappings(ds.id, { fullName: 'Full Name', email: 'Email', department: 'Dept' });
    return ds;
  }

  it('creates employees from sheet rows, labelling errors with sheet row numbers', async () => {
    const ds = await source(validCreds());
    const result = await googleSheetsConnector.sync(ds, prisma);
    expect(result).toEqual({ rowsSynced: 2, rowsFailed: 1, errors: ['Row 3: missing fullName — skipped'] });

    const employees = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { fullName: 'asc' } });
    expect(employees.map((e) => [e.fullName, e.email, e.department, e.externalId])).toEqual([
      ['Amina Otieno', 'amina@example.com', 'Engineering', null],
      ['Brian Kamau', null, null, null],
    ]);
  });

  it('updates people in place on a re-sync of a sheet with no ID column, adding nobody twice', async () => {
    const ds = await source(validCreds());
    await googleSheetsConnector.sync(ds, prisma);
    const before = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { fullName: 'asc' } });

    google.values = [
      ['Full Name ', 'Email', 'Dept'],
      ['Amina Otieno', 'AMINA@example.com', 'Platform'],
      ['Brian Kamau', 'brian@example.com', 'Sales'],
      ['Chao Wei', '', 'Finance'],
    ];
    const result = await googleSheetsConnector.sync(ds, prisma);
    expect(result.rowsSynced).toBe(3);

    const after = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { fullName: 'asc' } });
    expect(after.map((e) => [e.fullName, e.department])).toEqual([
      ['Amina Otieno', 'Platform'],
      ['Brian Kamau', 'Sales'],
      ['Chao Wei', 'Finance'],
    ]);
    expect(after.slice(0, 2).map((e) => e.id)).toEqual(before.map((e) => e.id));
  });

  it('reads employment type and status in any spelling, and keeps what it cannot read until it can', async () => {
    const ds = await source(validCreds());
    await confirmMappings(ds.id, { employmentType: 'Employment Type', status: 'Status' });
    const sheet = (last: [string, string]) => [
      ['Full Name', 'Employment Type', 'Status'],
      ['A', 'Full-time', 'Active'],
      ['B', 'PART TIME', 'On Leave'],
      ['C', 'Contract', 'Terminated'],
      ['D', 'Intern', ''],
      ['E', ...last],
    ];
    const people = async () =>
      (await prisma.employee.findMany({ where: { dataSourceId: ds.id }, orderBy: { fullName: 'asc' } })).map((e) => [e.employmentType, e.status, e.metadata]);

    google.values = sheet(['Zero hours', 'Seconded']);
    expect((await googleSheetsConnector.sync(ds, prisma)).rowsSynced).toBe(5);
    expect(await people()).toEqual([
      ['FULL_TIME', 'ACTIVE', null],
      ['PART_TIME', 'ON_LEAVE', null],
      ['CONTRACTOR', 'INACTIVE', null],
      ['INTERN', 'ACTIVE', null],
      [null, 'ACTIVE', { unreadValues: { employmentType: 'Zero hours', status: 'Seconded' } }],
    ]);

    google.values = sheet(['part_time', 'active']);
    await googleSheetsConnector.sync(ds, prisma);
    expect((await people())[4]).toEqual(['PART_TIME', 'ACTIVE', {}]);
  });

  it('links managers by ID, email or name, listed in any order, and keeps one it cannot find', async () => {
    const ds = await source(validCreds());
    await confirmMappings(ds.id, { managerId: 'Manager' });
    const managers = async () => {
      const people = await prisma.employee.findMany({ where: { dataSourceId: ds.id }, include: { manager: true }, orderBy: { fullName: 'asc' } });
      return people.map((p) => [p.manager?.fullName ?? null, p.metadata]);
    };
    google.values = [
      ['Full Name', 'Email', 'Manager'],
      ['Amina', 'amina@x.test', 'chao@x.test'],
      ['Brian', '', 'amina'],
      ['Chao', 'chao@x.test', 'Chao'],
      ['Dana', '', 'Somebody Else'],
    ];
    await googleSheetsConnector.sync(ds, prisma);
    expect(await managers()).toEqual([['Chao', null], ['Amina', null], [null, null], [null, { unknownManager: 'Somebody Else' }]]);

    google.values = [['Full Name', 'Email', 'Manager'], ['Amina', 'amina@x.test', ''], ['Dana', '', 'Amina']];
    await googleSheetsConnector.sync(ds, prisma);
    expect(await managers()).toEqual([[null, null], ['Amina', null], [null, null], ['Amina', {}]]);
  });

  it('takes the name of the spreadsheet, but never replaces a name someone chose', async () => {
    const nameAfterSync = async (name: string) => {
      const ds = await source(validCreds());
      const named = await prisma.dataSource.update({ where: { id: ds.id }, data: { name } });
      await googleSheetsConnector.sync(named, prisma);
      return (await prisma.dataSource.findUniqueOrThrow({ where: { id: ds.id } })).name;
    };
    expect(await nameAfterSync('Google Sheets — sheet_123')).toBe('Sample – Employees');
    expect(await nameAfterSync('Our people')).toBe('Our people');
  });

  it('records a row the database rejects and keeps going', async () => {
    const ds = await source(validCreds());
    await prisma.fieldMapping.create({ data: { dataSourceId: ds.id, canonicalField: 'startDate', sourceField: 'Start', confirmedByUser: true } });
    google.values = [['Full Name', 'Start'], ['Bad Date', 'not a date'], ['Good Date', '2026-01-15']];

    const result = await googleSheetsConnector.sync(ds, prisma);
    expect(result.rowsSynced).toBe(1);
    expect(result.rowsFailed).toBe(1);
    expect(result.errors[0]).toMatch(/^Row 2: /);
  });

  it('refreshes an expired token and stores the new one encrypted', async () => {
    const ds = await source(expiredCreds());
    await googleSheetsConnector.sync(ds, prisma);

    const stored = await prisma.dataSource.findUniqueOrThrow({ where: { id: ds.id } });
    expect(JSON.stringify(stored.credentials)).not.toContain('fresh-token');
    const creds = decryptCredentials<GoogleSheetsCredentials>(stored.credentials, ds.organisationId);
    expect(creds).toMatchObject({ accessToken: 'fresh-token', refreshToken: 'rotated-refresh', tokenExpiry: 9_999_999_999_999 });
  });

  it('keeps the old refresh token when Google does not rotate it', async () => {
    google.refresh = { access_token: 'fresh-2' };
    const ds = await source(expiredCreds());
    await googleSheetsConnector.detectColumns!(ds);

    const stored = await prisma.dataSource.findUniqueOrThrow({ where: { id: ds.id } });
    const creds = decryptCredentials<GoogleSheetsCredentials>(stored.credentials, ds.organisationId);
    expect(creds).toMatchObject({ accessToken: 'fresh-2', refreshToken: 'refresh-1' });
    expect(creds.tokenExpiry).toBeGreaterThan(Date.now());
  });
});

describe('choosing tabs', () => {
  const source = (creds: GoogleSheetsCredentials) =>
    ({ id: 'ds1', organisationId: 'org1', credentials: encryptCredentials(creds, 'org1') }) as unknown as DataSource;

  it('lists the tabs that hold cells, with their headers', async () => {
    google.tabs = [{ sheetId: 0, title: 'Staff' }, { sheetId: 7, title: "Q1 '26 visits" }, { sheetId: 8, title: 'Chart1', sheetType: 'OBJECT' }, { sheetId: 9, title: 'Empty' }];
    const found = await listSpreadsheetTabs(source(validCreds()));
    expect(found).toEqual({
      spreadsheetId: 'sheet_123',
      title: 'Sample – Employees',
      tabs: [
        { sheetId: 0, title: 'Staff', headers: ['Month', 'Visits'] },
        { sheetId: 7, title: "Q1 '26 visits", headers: ['Month', 'Visits'] },
        { sheetId: 9, title: 'Empty', headers: [] },
      ],
    });
    expect(google.ranges).toContain("'Q1 ''26 visits'!1:1");
  });

  it('reads the chosen tab by its ID, so a rename or reorder changes nothing', async () => {
    google.tabs = [{ sheetId: 3, title: 'New first tab' }, { sheetId: 7, title: 'Renamed visits' }];
    google.values = [['Month', 'Visits', '', 'Visits'], ['Jan 2026', 1200, 'x', 5], ['', ' '], ['Feb 2026', 0.5]];
    const { columns, rows } = await readSheetRows(source({ ...validCreds(), sheetId: 7 }), true);
    expect(google.ranges).toEqual(["'Renamed visits'"]);
    expect(google.options).toEqual(['UNFORMATTED_VALUE']);
    expect(columns).toEqual(['Month', 'Visits']);
    expect(rows).toEqual([{ Month: 'Jan 2026', Visits: 1200 }, { Month: 'Feb 2026', Visits: 0.5 }]);
  });

  it('reads tab 0 when chosen, and never another tab when the chosen one is gone', async () => {
    google.tabs = [{ sheetId: 5, title: 'Other' }, { sheetId: 0, title: 'Original' }];
    await readSheetRows(source({ ...validCreds(), sheetId: 0 }), false);
    expect(google.ranges).toEqual(["'Original'"]);
    expect(google.options).toEqual([undefined]);
    await expect(readSheetRows(source({ ...validCreds(), sheetId: 7 }), false)).rejects.toThrow('was deleted');
    expect(google.ranges).toHaveLength(1);
  });
});
