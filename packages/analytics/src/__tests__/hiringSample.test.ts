import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importHiringRows, prisma, suggestHiringColumns, suggestHiringKind, type HiringKind } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { buildReport, getOfferAcceptanceRate, getTimeToFill, parseReportPeriod } from '..';

// The sample sheet's Jobs and Offers tabs, as a user would import them (K3).
// IDs, dates and statuses only: the sheet's names, emails and salaries are left out.
// Its Applications tab is cut to the 25 applications that got an offer.

const JOBS: string[][] = [
  ['Job ID', 'Job Title', 'Department', 'Headcount', 'Status', 'Opened Date', 'Closed Date'],
  ['JOB-001', 'Engineering Manager', 'Engineering', '1', 'Filled', '2024-10-10', '2024-12-19'],
  ['JOB-002', 'Product Designer', 'Product', '1', 'Filled', '2024-12-18', '2025-02-24'],
  ['JOB-003', 'Operations Analyst', 'Operations', '1', 'Filled', '2025-03-22', '2025-05-02'],
  ['JOB-004', 'Customer Success Manager', 'Customer Success', '1', 'Filled', '2025-06-02', '2025-07-09'],
  ['JOB-005', 'Office Administrator', 'Operations', '1', 'Filled', '2025-05-20', '2025-07-07'],
  ['JOB-006', 'Financial Analyst', 'Finance', '1', 'Filled', '2025-06-16', '2025-08-08'],
  ['JOB-007', 'Account Executive', 'Sales', '1', 'Filled', '2025-11-17', '2026-01-12'],
  ['JOB-008', 'Marketing Specialist', 'Marketing', '1', 'Filled', '2026-01-09', '2026-03-19'],
  ['JOB-009', 'People Operations Specialist', 'People', '1', 'Filled', '2026-02-15', '2026-04-01'],
  ['JOB-010', 'Software Engineer', 'Engineering', '1', 'Filled', '2026-04-27', '2026-06-02'],
  ['JOB-011', 'Engineering Manager', 'Engineering', '1', 'Filled', '2026-04-02', '2026-05-13'],
  ['JOB-012', 'Finance Manager', 'Finance', '1', 'Filled', '2026-05-04', '2026-06-27'],
  ['JOB-013', 'Support Specialist', 'Customer Success', '1', 'Filled', '2026-05-21', '2026-07-13'],
  ['JOB-014', 'Engineering Manager', 'Engineering', '1', 'Filled', '2026-06-20', '2026-08-01'],
  ['JOB-015', 'Customer Success Specialist', 'Customer Success', '3', 'Open', '2026-10-05', ''],
  ['JOB-016', 'Backend Engineer', 'Engineering', '1', 'Open', '2026-09-14', ''],
  ['JOB-017', 'Data Analyst', 'Finance', '1', 'Open', '2026-11-02', ''],
  ['JOB-018', 'Sales Development Rep', 'Sales', '2', 'Open', '2026-11-16', ''],
  ['JOB-019', 'Product Designer', 'Product', '1', 'Open', '2026-10-20', ''],
  ['JOB-020', 'Marketing Intern', 'Marketing', '1', 'Open', '2026-12-01', ''],
  ['JOB-021', 'Finance Manager', 'Finance', '1', 'On hold', '2026-08-10', ''],
  ['JOB-022', 'QA Engineer', 'Engineering', '1', 'Cancelled', '2026-06-01', '2026-07-20'],
];

const OFFERS: string[][] = [
  ['Offer ID', 'Application ID', 'Job ID', 'Candidate ID', 'Sent Date', 'Status', 'Response Date'],
  ['OFF-001', 'APP-0054', 'JOB-001', 'CAN-0045', '2024-12-07', 'Accepted', '2024-12-19'],
  ['OFF-002', 'APP-0091', 'JOB-002', 'CAN-0080', '2025-01-16', 'Declined', '2025-01-20'],
  ['OFF-003', 'APP-0103', 'JOB-002', 'CAN-0091', '2025-02-12', 'Accepted', '2025-02-24'],
  ['OFF-004', 'APP-0137', 'JOB-003', 'CAN-0121', '2025-04-16', 'Declined', '2025-04-20'],
  ['OFF-005', 'APP-0156', 'JOB-003', 'CAN-0139', '2025-04-24', 'Accepted', '2025-05-02'],
  ['OFF-006', 'APP-0214', 'JOB-005', 'CAN-0194', '2025-06-05', 'Declined', '2025-06-10'],
  ['OFF-007', 'APP-0262', 'JOB-005', 'CAN-0238', '2025-06-25', 'Accepted', '2025-07-07'],
  ['OFF-008', 'APP-0208', 'JOB-004', 'CAN-0188', '2025-07-01', 'Accepted', '2025-07-09'],
  ['OFF-009', 'APP-0263', 'JOB-006', 'CAN-0239', '2025-07-30', 'Declined', '2025-08-06'],
  ['OFF-010', 'APP-0294', 'JOB-006', 'CAN-0268', '2025-07-31', 'Accepted', '2025-08-08'],
  ['OFF-011', 'APP-0302', 'JOB-007', 'CAN-0273', '2025-12-12', 'Expired', ''],
  ['OFF-012', 'APP-0329', 'JOB-007', 'CAN-0298', '2026-01-01', 'Accepted', '2026-01-12'],
  ['OFF-013', 'APP-0334', 'JOB-008', 'CAN-0303', '2026-02-20', 'Declined', '2026-02-24'],
  ['OFF-014', 'APP-0361', 'JOB-008', 'CAN-0330', '2026-03-08', 'Accepted', '2026-03-19'],
  ['OFF-015', 'APP-0398', 'JOB-009', 'CAN-0365', '2026-03-25', 'Accepted', '2026-04-01'],
  ['OFF-016', 'APP-0385', 'JOB-009', 'CAN-0353', '2026-03-27', 'Expired', ''],
  ['OFF-017', 'APP-0470', 'JOB-011', 'CAN-0432', '2026-05-07', 'Accepted', '2026-05-13'],
  ['OFF-018', 'APP-0429', 'JOB-011', 'CAN-0394', '2026-05-09', 'Expired', ''],
  ['OFF-019', 'APP-0427', 'JOB-010', 'CAN-0392', '2026-05-27', 'Accepted', '2026-06-02'],
  ['OFF-020', 'APP-0505', 'JOB-012', 'CAN-0466', '2026-06-18', 'Accepted', '2026-06-27'],
  ['OFF-021', 'APP-0516', 'JOB-013', 'CAN-0477', '2026-06-30', 'Declined', '2026-07-05'],
  ['OFF-022', 'APP-0541', 'JOB-013', 'CAN-0501', '2026-06-30', 'Accepted', '2026-07-13'],
  ['OFF-023', 'APP-0570', 'JOB-014', 'CAN-0529', '2026-07-25', 'Accepted', '2026-08-01'],
  ['OFF-024', 'APP-0654', 'JOB-016', 'CAN-0605', '2026-10-13', 'Expired', ''],
  ['OFF-025', 'APP-0586', 'JOB-015', 'CAN-0544', '2026-10-22', 'Expired', ''],
];

const APPLICATIONS: string[][] = [
  ['Application ID', 'Candidate ID', 'Job ID'],
  ...OFFERS.slice(1).map(([, app, job, candidate]) => [app!, candidate!, job!]),
];

/** A tab as the sheet reader gives it: one object per row, keyed by header. */
function rowsOf(tab: string[][]): Record<string, string>[] {
  const [headers, ...body] = tab;
  return body.map((r) => Object.fromEntries(headers!.map((h, i) => [h, r[i] ?? ''])));
}

const NOW = new Date(2026, 11, 27);
const LAST_12_MONTHS = { from: new Date(2025, 11, 26), to: new Date(2026, 11, 26, 23, 59, 59, 999) };
const ALL_TIME = { from: new Date(2000, 0, 1), to: NOW };

describe('suggesting a hiring import from the sample headers', () => {
  it('reads each tab as its own kind and maps its columns', () => {
    expect(suggestHiringKind(JOBS[0]!)).toBe('jobs');
    expect(suggestHiringKind(APPLICATIONS[0]!)).toBe('applications');
    expect(suggestHiringKind(OFFERS[0]!)).toBe('offers');
    expect(suggestHiringColumns('jobs', JOBS[0]!)).toMatchObject({ externalId: 'Job ID', title: 'Job Title', openings: 'Headcount', status: 'Status', openedAt: 'Opened Date', closedAt: 'Closed Date' });
    expect(suggestHiringColumns('offers', OFFERS[0]!)).toMatchObject({ externalId: 'Offer ID', application: 'Application ID', status: 'Status', sentAt: 'Sent Date', respondedAt: 'Response Date' });
  });
});

describe.skipIf(!hasTestDatabase)('the sample sheet, imported', () => {
  let orgId: string;
  const sources: Partial<Record<HiringKind, string>> = {};

  const load = (kind: HiringKind, tab: string[][]) =>
    importHiringRows(prisma, {
      organisationId: orgId,
      dataSourceId: sources[kind]!,
      target: { kind, columns: suggestHiringColumns(kind, tab[0]!) },
      rows: rowsOf(tab),
    });

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Hiring Sample Org')).id;
    for (const kind of ['jobs', 'applications', 'offers'] as const) {
      sources[kind] = (await prisma.dataSource.create({ data: { organisationId: orgId, name: kind, kind: 'GOOGLE_SHEETS', status: 'ACTIVE' } })).id;
    }
    for (const [kind, tab] of [['jobs', JOBS], ['applications', APPLICATIONS], ['offers', OFFERS]] as const) {
      const result = await load(kind, tab);
      expect(result.errors).toEqual([]);
      expect(result.rowsImported).toBe(tab.length - 1);
    }
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('gives the expected offer acceptance and time to fill', async () => {
    expect(await getOfferAcceptanceRate(orgId, LAST_12_MONTHS.from, LAST_12_MONTHS.to)).toBe(57.14); // 8 of 14
    expect(await getOfferAcceptanceRate(orgId, ALL_TIME.from, ALL_TIME.to)).toBe(56); // 14 of 25
    expect(await getTimeToFill(orgId, LAST_12_MONTHS)).toBe(50); // 396 days over 8 roles
    expect(await getTimeToFill(orgId, ALL_TIME)).toBe(51); // 14 roles
  });

  it('gives the same hiring numbers on the monthly report', async () => {
    const june = parseReportPeriod('month', '2026-06', NOW)!;
    const report = await buildReport(orgId, 'monthly-workforce', june, NOW);
    const value = (key: string) => report.figures.find((f) => f.key === key)!.value;
    expect(value('rolesFilled')).toBe(2); // JOB-010 and JOB-012
    expect(value('timeToFill')).toBe(45); // 36 and 54 days
    expect(value('offerAcceptance')).toBe(66.7); // 2 of 3
    expect(report.openRoles).toBe(6);
    expect(report.openPositions).toBe(9);
  });

  it('adds nothing when the same sheet is imported again', async () => {
    for (const [kind, tab] of [['jobs', JOBS], ['applications', APPLICATIONS], ['offers', OFFERS]] as const) {
      expect(await load(kind, tab)).toMatchObject({ rowsImported: tab.length - 1, errors: [], removed: 0 });
    }
    expect(await prisma.pipelineRole.count({ where: { organisationId: orgId } })).toBe(22);
    expect(await prisma.application.count({ where: { pipelineRole: { organisationId: orgId } } })).toBe(25);
    expect(await prisma.offer.count({ where: { organisationId: orgId } })).toBe(25);
    expect(await getOfferAcceptanceRate(orgId, ALL_TIME.from, ALL_TIME.to)).toBe(56);
  });

  it('removes rows gone from the sheet only after a run with no failed rows', async () => {
    const withoutLast = OFFERS.slice(0, -1);
    const broken = [...withoutLast, ['OFF-099', 'APP-9999', 'JOB-015', 'CAN-9999', '2026-11-01', 'Accepted', '']];

    const failed = await load('offers', broken);
    expect(failed.errors).toHaveLength(1);
    expect(failed.removed).toBe(0);
    expect(await prisma.offer.count({ where: { organisationId: orgId } })).toBe(25);

    expect(await load('offers', withoutLast)).toMatchObject({ errors: [], removed: 1 });
    expect(await prisma.offer.count({ where: { organisationId: orgId } })).toBe(24);
    await load('offers', OFFERS);
  });
});
