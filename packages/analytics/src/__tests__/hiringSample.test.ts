import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importHiringRows, prisma, suggestHiringColumns, suggestHiringKind, type HiringKind } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { rowsOf, SAMPLE_JOBS as JOBS, SAMPLE_OFFERS as OFFERS } from '@koora/db/src/testingSample';
import { buildReport, getOfferAcceptanceRate, getTimeToFill, parseReportPeriod } from '..';

// The sample sheet's Jobs and Offers tabs, as a user would import them (K3).
// Its Applications tab is cut to the 25 applications that got an offer.
const APPLICATIONS: string[][] = [
  ['Application ID', 'Candidate ID', 'Job ID'],
  ...OFFERS.slice(1).map(([, app, job, candidate]) => [app!, candidate!, job!]),
];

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
