import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  FULL_ACCESS,
  METRIC_FIELDS,
  addDimensionAlias,
  applyDashboardFilters,
  describeMetricSource,
  executeMetric,
  getAttritionRate,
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
  linkDimensionField,
  type DashboardFilters,
  type MetricConfig,
} from '..';
import { daysAgo, seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

const base = { filters: [], rateFilters: [] };
const hiresCard: MetricConfig = { ...base, field: 'employee.count', aggregation: 'count', dateField: 'employee.startDate', dateWindow: 'last_30' };

describe('fitting a card to the dashboard filters (D0.2)', () => {
  const from = new Date('2026-01-01T00:00:00Z');
  const to = new Date('2026-03-31T23:59:59.999Z');

  it('replaces the card’s period and says so', () => {
    const r = applyDashboardFilters(hiresCard, METRIC_FIELDS, { from, to });
    expect(r.config).toMatchObject({ dateWindow: 'custom', dateFrom: from.toISOString(), dateTo: to.toISOString() });
    expect(r.notes.map((n) => n.badge)).toEqual(['Dashboard dates']);
    expect(hiresCard.dateWindow).toBe('last_30');
  });

  it('reports dates it cannot apply', () => {
    const card: MetricConfig = { ...base, field: 'employee.count', aggregation: 'count' };
    const r = applyDashboardFilters(card, METRIC_FIELDS, { from, to, departments: ['Sales'] });
    expect(r.config).toBe(card);
    expect(r.departments).toEqual(['Sales']);
    expect(r.notes.map((n) => n.badge)).toEqual(['Dates not applied']);
  });

  it('changes nothing without dashboard filters', () => {
    expect(applyDashboardFilters(hiresCard, METRIC_FIELDS, undefined)).toEqual({ config: hiresCard, departments: undefined, notes: [] });
    expect(applyDashboardFilters(hiresCard, METRIC_FIELDS, { departments: [] }).notes).toEqual([]);
  });
});

describe.skipIf(!hasTestDatabase)('dashboard filters on fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;
  const last = (days: number): { from: Date; to: Date } => ({ from: daysAgo(days), to: new Date() });

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
    const dataset = async (key: string, name: string, columns: Array<[string, string]>, rows: object[]) => {
      const d = await prisma.dataset.create({ data: { organisationId: orgId, key, name, grain: 'month' } });
      await prisma.fieldDefinition.createMany({
        data: columns.map(([k, type]) => ({ organisationId: orgId, entity: key, key: k, label: k, type })),
      });
      await prisma.datasetRow.createMany({ data: rows.map((attributes) => ({ organisationId: orgId, datasetId: d.id, attributes })) });
    };
    await dataset('ds_training', 'Training', [['team', 'string'], ['hours', 'number']], [
      { team: 'Engineering', hours: 10 },
      { team: 'Eng', hours: 5 },
      { team: 'Sales', hours: 7 },
      { hours: 100 },
    ]);
    await dataset('ds_budget', 'Budget', [['spend', 'number']], [{ spend: 40 }, { spend: 2 }]);
    await linkDimensionField(orgId, 'department', 'ds_training.attr.team');
    await addDimensionAlias(orgId, 'department', 'Eng', 'Engineering');
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  // ── Built-in cards ─────────────────────────────────────────────────────────

  it('counts every selected department, not only the first', async () => {
    const { from, to } = last(30);
    expect(await getHeadcount(orgId, new Date(), ['Engineering', 'Sales'])).toBe(4);
    expect(await getHiresByPeriod(orgId, from, to, ['Engineering', 'Marketing'])).toBe(2);
    expect(await getHiresByPeriod(orgId, from, to, [])).toBe(2);
    expect(await getHiresByPeriod(orgId, from, to, 'Engineering')).toBe(1);
  });

  it('works out a rate over the combined group, not as an average of rates', async () => {
    const { from, to } = last(60);
    // Engineering: 1 accepted of 2. Sales: 1 accepted of 2. Both: 2 of 4.
    expect(await getOfferAcceptanceRate(orgId, from, to, ['Engineering'])).toBe(50);
    expect(await getOfferAcceptanceRate(orgId, from, to, ['Engineering', 'Sales'])).toBe(50);
    expect(await getOfferAcceptanceRate(orgId, daysAgo(28), to, ['Engineering', 'Sales'])).toBeCloseTo(33.3, 0);
    expect(await getOfferAcceptanceRate(orgId, from, to, ['Marketing'])).toBeNull();
    expect(await getAttritionRate(orgId, from, to, ['Engineering'])).toBe(0);
    const sales = await getAttritionRate(orgId, from, to, ['Sales']);
    const both = await getAttritionRate(orgId, from, to, ['Sales', 'Engineering']);
    expect(both).toBeGreaterThan(0);
    expect(both).toBeLessThan(sales);
  });

  it('follows dates and departments for time to fill', async () => {
    expect(await getTimeToFill(orgId, last(60), ['Engineering'])).toBe(35);
    expect(await getTimeToFill(orgId, last(60), ['Sales'])).toBe(20);
    expect(await getTimeToFill(orgId, last(60), ['Engineering', 'Sales'])).toBe(28); // (35 + 20) / 2, in whole days
    expect(await getTimeToFill(orgId, last(25))).toBe(35);
    expect(await getTimeToFill(orgId, last(10))).toBeNull();
  });

  it('filters the charts by department', async () => {
    const sum = (rows: Array<{ count: number }>) => rows.reduce((n, r) => n + r.count, 0);
    expect((await getHeadcountByDepartment(orgId, ['Engineering', 'Sales'])).map((r) => r.department).sort()).toEqual(['Engineering', 'Sales']);
    expect(sum(await getPipelineFunnel(orgId, ['Sales']))).toBe(2);
    expect(sum(await getPipelineFunnel(orgId, ['Sales', 'Engineering']))).toBe(5);
    for (const fn of [getHeadcountByLocation, getHeadcountByEmploymentType, getHeadcountByLevel]) {
      const one = JSON.stringify(await fn(orgId, ['Marketing']));
      expect(JSON.parse(one)).toHaveLength(1);
      expect(JSON.parse(JSON.stringify(await fn(orgId)))).not.toHaveLength(1);
    }
  });

  it('ends the month-by-month charts at the end of the period', async () => {
    const until = daysAgo(100);
    const month = (d: Date) => d.toISOString().slice(0, 7);
    const trend = await getHeadcountTrend(orgId, 3, undefined, until);
    expect(trend).toHaveLength(3);
    const monthly = await getMonthlyHiresAndAttrition(orgId, 3, ['Sales'], until);
    expect(monthly).toHaveLength(3);
    const marketing = await getHeadcountTrend(orgId, 2, ['Marketing']);
    expect(marketing.at(-1)!.count).toBe(month(daysAgo(5)) <= month(new Date()) ? 1 : 0);
  });

  // ── Custom cards give the built-in numbers ─────────────────────────────────

  const DATES = { 'last 90 days': () => last(90), 'last 30 days': () => last(30), 'an earlier range': () => ({ from: daysAgo(60), to: daysAgo(22) }) };
  const DEPARTMENTS = { 'every department': [], 'one department': ['Engineering'], 'two departments': ['Engineering', 'Sales'], 'a department without hires': ['Nobody'] };
  const combos = Object.entries(DATES).flatMap(([d, range]) =>
    Object.entries(DEPARTMENTS).map(([name, departments]) => ({ name: `${d}, ${name}`, range, departments })),
  );

  it.each(combos)('shows the built-in number on a custom card: $name', async ({ range, departments }) => {
    const { from, to } = range();
    const dashboard: DashboardFilters = { from, to, departments };
    const run = async (config: MetricConfig) => {
      const r = await executeMetric(orgId, config, undefined, undefined, dashboard);
      expect(r.error).toBeUndefined();
      return r;
    };

    expect((await run(hiresCard)).value).toBe(await getHiresByPeriod(orgId, from, to, departments));

    const offers = await run({
      ...base, field: 'offer.count', aggregation: 'rate', dateField: 'offer.extendedAt', dateWindow: 'all_time',
      rateFilters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }],
    });
    expect(offers.value).toBeCloseTo((await getOfferAcceptanceRate(orgId, from, to, departments))!, 0);

    // Headcount has no period: both are as of today.
    const headcount = await run({ ...base, field: 'employee.count', aggregation: 'count', filters: [{ field: 'employee.status', operator: 'not_equals', value: 'INACTIVE' }] });
    expect(headcount.value).toBe(await getHeadcount(orgId, new Date(), departments));
    expect(headcount.filterNotes?.map((n) => n.badge)).toEqual(['Dates not applied']);

    const stages = await run({ ...base, field: 'application.count', aggregation: 'count', groupBy: 'application.stage' });
    const funnel = await getPipelineFunnel(orgId, departments);
    expect(Object.fromEntries((stages.breakdown ?? []).map((b) => [b.label, b.value]))).toEqual(
      Object.fromEntries(funnel.filter((f) => f.count > 0).map((f) => [f.stage, f.count])),
    );
  });

  // ── Custom cards on their own ──────────────────────────────────────────────

  it('keeps the card’s own department filter as well as the dashboard’s', async () => {
    const card: MetricConfig = { ...hiresCard, filters: [{ field: 'employee.department', operator: 'equals', value: 'Engineering' }] };
    const run = (departments: string[]) => executeMetric(orgId, card, undefined, undefined, { ...last(60), departments });
    expect((await run([])).value).toBe(2);
    expect((await run(['Engineering', 'Marketing'])).value).toBe(2);
    expect((await run(['Marketing'])).value).toBe(0);
  });

  it('filters both sides of a ratio', async () => {
    const perOpenRole: MetricConfig = {
      ...base, field: 'application.count', aggregation: 'ratio', measure: 'count',
      denominator: { field: 'pipelineRole.count', aggregation: 'count', filters: [] },
    };
    const run = async (departments: string[]) => (await executeMetric(orgId, perOpenRole, undefined, undefined, { departments })).value;
    expect(await run([])).toBe(1.25);
    expect(await run(['Sales'])).toBe(1);
    expect(await run(['Engineering'])).toBe(1.5);
  });

  it('compares with the period before the dashboard’s dates', async () => {
    const r = await executeMetric(orgId, { ...hiresCard, comparison: { type: 'previous_period' } }, undefined, undefined, { ...last(30), departments: ['Engineering'] });
    expect(r.value).toBe(1);
    // e5 started 45 days ago, inside the 30 days before.
    expect(r.comparison?.previousValue).toBe(1);
  });

  it('filters an uploaded dataset through its linked department, aliases included', async () => {
    const hours: MetricConfig = { ...base, field: 'ds_training.attr.hours', aggregation: 'sum' };
    const run = (departments: string[]) => executeMetric(orgId, hours, undefined, undefined, { departments });
    expect((await run([])).value).toBe(122);
    expect((await run(['Engineering'])).value).toBe(15);
    expect((await run(['Engineering', 'Sales'])).value).toBe(22);
    expect((await run(['Engineering'])).filterNotes).toBeUndefined();
  });

  it('says when a dataset has no department to filter by', async () => {
    const r = await executeMetric(orgId, { ...base, field: 'ds_budget.attr.spend', aggregation: 'sum' }, undefined, undefined, { departments: ['Sales'] });
    expect(r.value).toBe(42);
    expect(r.filterNotes?.[0]).toMatchObject({ badge: 'Department not applied' });
    expect(r.filterNotes?.[0]?.detail).toContain('Budget');
  });

  it('does not filter by a department field the viewer may not see', async () => {
    await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, entity: 'ds_training', key: 'team' }, data: { restricted: true } });
    try {
      const hours: MetricConfig = { ...base, field: 'ds_training.attr.hours', aggregation: 'sum' };
      const member = await executeMetric(orgId, hours, undefined, undefined, { departments: ['Sales'] });
      expect(member.filterNotes?.map((n) => n.badge)).toEqual(['Department not applied']);
      expect(member.value).toBe(122);
      expect((await executeMetric(orgId, hours, undefined, FULL_ACCESS, { departments: ['Sales'] })).value).toBe(7);
    } finally {
      await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, entity: 'ds_training', key: 'team' }, data: { restricted: false } });
    }
  });

  it('describes the number on screen in View source', async () => {
    const { from, to } = last(60);
    const s = await describeMetricSource(orgId, { kind: 'custom', metricKey: 'recent-hires-30d', from, to, departments: ['Engineering', 'Sales'] });
    expect(s.filters).toContain('Department is one of Engineering, Sales');
    expect(s.notes.join(' ')).toContain("instead of the card's own period");
    expect(s.notes.join(' ')).not.toContain('No filters');
  });

  it('never reaches another organisation', async () => {
    const r = await executeMetric(noiseOrgId, hiresCard, undefined, undefined, { ...last(400), departments: ['Engineering', 'Sales'] });
    expect(r.value).toBe(1);
    expect(await getHiresByPeriod(noiseOrgId, daysAgo(400), new Date(), ['Engineering', 'Sales'])).toBe(1);
  });
});
