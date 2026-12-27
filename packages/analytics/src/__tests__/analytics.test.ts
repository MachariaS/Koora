import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  getAttritionRate,
  getDepartmentAttrition,
  getHeadcount,
  getHeadcountByDepartment,
  getHeadcountByEmploymentType,
  getHeadcountByLevel,
  getHeadcountByLocation,
  getHeadcountTrend,
  getHiresByPeriod,
  getMonthlyHiresAndAttrition,
  getOfferAcceptanceRate,
  getPipelineFunnel,
  getTimeToFill,
} from '..';
import { daysAgo, seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

describe.skipIf(!hasTestDatabase)('analytics functions against fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;
  let emptyOrgId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
    emptyOrgId = (await prisma.organisation.create({ data: { name: 'Empty', slug: `test-empty-${Date.now()}-${Math.random()}` } })).id;
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId, emptyOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('counts headcount today, in the past and by department', async () => {
    expect(await getHeadcount(orgId)).toBe(5);
    expect(await getHeadcount(orgId, daysAgo(90))).toBe(3);
    expect(await getHeadcount(orgId, new Date(), 'Engineering')).toBe(3);
  });

  it('builds a headcount trend ending at today’s headcount', async () => {
    const trend = await getHeadcountTrend(orgId, 3);
    expect(trend).toHaveLength(3);
    expect(trend.at(-1)?.count).toBe(5);
  });

  it('computes attrition overall, by department, and 0 for an empty org', async () => {
    // 1 departure; headcount 3 at the start and 5 at the end → avg 4.
    expect(await getAttritionRate(orgId, daysAgo(90), new Date())).toBe(25);
    // Sales: 1 departure; headcount 2 → 1, avg 1.5.
    expect(await getAttritionRate(orgId, daysAgo(90), new Date(), 'Sales')).toBe(66.67);
    expect(await getAttritionRate(emptyOrgId, daysAgo(90), new Date())).toBe(0);

    const byDept = await getDepartmentAttrition(orgId, daysAgo(90), new Date());
    expect(byDept[0]).toEqual({ department: 'Sales', rate: 66.67 });
    expect(byDept.find((d) => d.department === 'Engineering')?.rate).toBe(0);
  });

  it('counts hires in a period', async () => {
    expect(await getHiresByPeriod(orgId, daysAgo(30), new Date())).toBe(2);
    expect(await getHiresByPeriod(orgId, daysAgo(60), new Date(), 'Engineering')).toBe(2);
  });

  it('averages time to fill over roles filled in the last 90 days', async () => {
    // 35 and 20 days → 27.5 → 28.
    expect(await getTimeToFill(orgId)).toBe(28);
    expect(await getTimeToFill(emptyOrgId)).toBeNull();
  });

  it('computes offer acceptance rate for offers extended in the window', async () => {
    // Extended in the last 30 days: ACCEPTED, DECLINED, PENDING.
    expect(await getOfferAcceptanceRate(orgId, daysAgo(30), new Date())).toBe(33.33);
    expect(await getOfferAcceptanceRate(emptyOrgId, daysAgo(30), new Date())).toBeNull();
  });

  it('builds the pipeline funnel from this org’s applications only', async () => {
    const funnel = await getPipelineFunnel(orgId);
    expect(Object.fromEntries(funnel.map((f) => [f.stage, f.count]))).toEqual({ Applied: 2, Offer: 2, Interview: 1 });
  });

  it('breaks current headcount down by department, location, type and level', async () => {
    const byDept = await getHeadcountByDepartment(orgId);
    expect(byDept[0]).toEqual({ department: 'Engineering', count: 3 });
    expect(Object.fromEntries(byDept.map((p) => [p.department, p.count]))).toEqual({ Engineering: 3, Sales: 1, Marketing: 1 });

    const byLocation = Object.fromEntries((await getHeadcountByLocation(orgId)).map((p) => [p.label, p.count]));
    expect(byLocation).toEqual({ Nairobi: 3, Remote: 1, Lagos: 1 });

    const byType = Object.fromEntries((await getHeadcountByEmploymentType(orgId)).map((p) => [p.label, p.count]));
    expect(byType).toEqual({ FULL_TIME: 3, PART_TIME: 1, INTERN: 1 });

    const byLevel = Object.fromEntries((await getHeadcountByLevel(orgId)).map((p) => [p.label, p.count]));
    expect(byLevel).toEqual({ L3: 2, L4: 1, L1: 1 });
  });

  it('totals monthly hires and departures over the window', async () => {
    const points = await getMonthlyHiresAndAttrition(orgId, 12);
    expect(points).toHaveLength(12);
    // e1 started 400 days ago, outside a 12-month window; the other 5 are inside.
    expect(points.reduce((n, p) => n + p.hires, 0)).toBe(5);
    expect(points.reduce((n, p) => n + p.departures, 0)).toBe(1);
  });
});
