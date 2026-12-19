import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { buildReport, getAttritionRate, getHeadcount, getHiresByPeriod, latestCompletePeriod, listReportPeriods, parseReportPeriod, workforceMovement } from '..';
import { seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

describe('report periods', () => {
  const now = new Date(2026, 0, 15);

  it('reads month and quarter keys, and refuses malformed or future ones', () => {
    expect(parseReportPeriod('month', '2025-11', now)).toMatchObject({ key: '2025-11', label: 'November 2025', from: new Date(2025, 10, 1), to: new Date(2025, 10, 30, 23, 59, 59, 999) });
    expect(parseReportPeriod('quarter', '2025-Q4', now)).toMatchObject({ label: 'Q4 2025', from: new Date(2025, 9, 1), to: new Date(2025, 11, 31, 23, 59, 59, 999) });
    for (const bad of ['2025-13', '2025-Q1', '2026-02', '', "2025-11'"]) expect(parseReportPeriod('month', bad, now)).toBeNull();
  });

  it('lists back across the new year and picks the last one that ended', () => {
    expect(listReportPeriods('month', 3, now).map((p) => p.key)).toEqual(['2026-01', '2025-12', '2025-11']);
    expect(listReportPeriods('quarter', 3, now).map((p) => p.key)).toEqual(['2026-Q1', '2025-Q4', '2025-Q3']);
    expect(latestCompletePeriod('quarter', now).key).toBe('2025-Q4');
  });
});

describe('workforce movement', () => {
  const person = (start: Date | null, end: Date | null = null) => ({ startDate: start, endDate: end, department: null, location: null, employmentType: null });
  const from = new Date(2026, 2, 1);
  const to = new Date(2026, 2, 31, 23, 59, 59, 999);

  it('adds up, including people who start on the first or leave on the last day', () => {
    const m = workforceMovement(
      [person(new Date(2025, 0, 1)), person(from), person(new Date(2025, 0, 1), new Date(2026, 2, 31)), person(new Date(2026, 2, 5), new Date(2026, 2, 20)), person(new Date(2026, 5, 1))],
      from,
      to,
    );
    expect(m).toMatchObject({ opening: 2, hires: 2, leavers: 2, closing: 2 });
    expect(m.opening + m.hires - m.leavers).toBe(m.closing);
  });

  it('has no attrition without headcount', () => {
    expect(workforceMovement([], from, to).attrition).toBeNull();
  });
});

describe.skipIf(!hasTestDatabase)('reports on fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
  });
  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('agrees with the built-in cards for the same period, in one organisation', async () => {
    for (const period of listReportPeriods('month', 3)) {
      const now = new Date();
      const report = await buildReport(orgId, 'monthly-workforce', period, now);
      const value = (key: string) => report.figures.find((f) => f.key === key)!.value;
      expect(value('headcount')).toBe(await getHeadcount(orgId, report.asOf));
      expect(value('hires')).toBe(await getHiresByPeriod(orgId, period.from, report.asOf));
      expect(value('attrition') ?? 0).toBeCloseTo(await getAttritionRate(orgId, period.from, report.asOf), 0);
      expect(report.trend).toHaveLength(12);
      expect(report.trend.at(-1)!.headcount).toBe(report.closing);
      const sum = (k: 'opening' | 'hires' | 'leavers' | 'closing') => report.departments.reduce((n, d) => n + d[k], 0);
      expect([sum('opening'), sum('hires'), sum('leavers'), sum('closing')]).toEqual([report.opening, value('hires'), value('leavers'), report.closing]);
      expect(report.mix.location.reduce((n, l) => n + l.count, 0)).toBe(report.closing);
    }
  });

  it('marks a period that is still running, and carries no names', async () => {
    const report = await buildReport(orgId, 'quarterly-board', listReportPeriods('quarter', 1)[0]!);
    expect(report).toMatchObject({ inProgress: true, closing: 5, openRoles: 1 });
    expect(report.trend).toHaveLength(8);
    expect(report.figures.map((f) => f.key)).toContain('attrition12m');
    expect(JSON.stringify(report)).not.toMatch(/E One|Candidate|Backend Engineer/);
  });

  it('shows nothing measured as empty, not zero', async () => {
    const report = await buildReport(noiseOrgId, 'monthly-workforce', parseReportPeriod('month', '2020-01')!);
    expect(report.figures.find((f) => f.key === 'timeToFill')!.value).toBeNull();
    expect(report.figures.find((f) => f.key === 'offerAcceptance')!.value).toBeNull();
    expect(report.departments).toEqual([]);
  });
});
