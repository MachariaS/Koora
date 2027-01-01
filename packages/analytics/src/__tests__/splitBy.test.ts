import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { EMPTY_SPLIT_LABEL, executeMetric, FULL_ACCESS, periodsBetween, type MetricResult } from '..';
import { seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

const asMap = (items?: Array<{ label: string; value: number }>) => Object.fromEntries((items ?? []).map((b) => [b.label, b.value]));

const cell = (r: MetricResult, row: string, column: string) =>
  r.split?.cells.find((c) => c.row === row && c.column === column)?.value;

describe('periodsBetween', () => {
  it('lists every period, including across a year and from the end of a month', () => {
    expect(periodsBetween(new Date('2025-10-31'), new Date('2026-02-01'), 'month')).toEqual(['2025-10', '2025-11', '2025-12', '2026-01', '2026-02']);
    expect(periodsBetween(new Date('2025-11-30'), new Date('2026-05-01'), 'quarter')).toEqual(['2025-Q4', '2026-Q1', '2026-Q2']);
    expect(periodsBetween(new Date('2026-01-01'), new Date('2026-01-01'), 'day')).toEqual(['2026-01-01']);
    expect(periodsBetween(new Date('2026-01-07'), new Date('2026-01-19'), 'week')).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
  });
});

describe.skipIf(!hasTestDatabase)('second breakdown and date levels (D2.1)', () => {
  let orgId: string;
  let noiseOrgId: string;
  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
  });
  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });
  const run = (config: Record<string, unknown>) => executeMetric(orgId, config, undefined, FULL_ACCESS);

  it('counts pairs of groups, only for this organisation', async () => {
    const r = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', splitBy: 'employee.employmentType' });
    expect(r.error).toBeUndefined();
    expect(r.value).toBe(6);
    expect(asMap(r.breakdown)).toEqual({ Engineering: 3, Sales: 2, Marketing: 1 });
    expect(asMap(r.split!.columns)).toEqual({ FULL_TIME: 3, PART_TIME: 1, CONTRACTOR: 1, INTERN: 1 });
    expect(cell(r, 'Engineering', 'FULL_TIME')).toBe(2);
    expect(cell(r, 'Marketing', 'INTERN')).toBeUndefined();
    expect(r.split).toMatchObject({ total: 6, additive: true, filterKey: 'employee.employmentType' });
  });

  it('keeps records with nothing in the second field, so columns add up to their rows', async () => {
    const r = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', splitBy: 'employee.level' });
    expect(cell(r, 'Engineering', EMPTY_SPLIT_LABEL)).toBe(1);
    expect(r.split!.columns.at(-1)!.label).toBe(EMPTY_SPLIT_LABEL);
  });

  it('says how many records the rows leave out', async () => {
    const r = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.level', splitBy: 'employee.department' });
    expect(r.value).toBe(6);
    expect(r.split).toMatchObject({ total: 5, withoutRow: 1 });
  });

  it('measures subtotals over records instead of adding them up', async () => {
    const r = await run({ field: 'employee.level', aggregation: 'distinct_count', groupBy: 'employee.department', splitBy: 'employee.status' });
    // ACTIVE holds L3, L4 (Engineering), L3 (Sales), L1: three levels, though its cells add up to four.
    expect(asMap(r.split!.columns).ACTIVE).toBe(3);
    expect(r.split!.additive).toBeUndefined();

    const avg = await run({ field: 'offer.baseSalary', aggregation: 'average', groupBy: 'offer.status', splitBy: 'offer.extendedAt', dateLevel: 'year' });
    // The yearly averages hold 100k, 120k, 90k and 80k between them, never their sum.
    expect(avg.split!.total).toBe(97_500);
    expect(avg.split!.columns.every((c) => c.value <= 120_000)).toBe(true);
  });

  it('works with ratios inside one dataset', async () => {
    const config = {
      field: 'employee.count', aggregation: 'ratio', percent: true,
      filters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }],
      denominator: { field: 'employee.count' },
      groupBy: 'employee.department', splitBy: 'employee.employmentType',
    };
    const r = await run(config);
    expect(r.error).toBeUndefined();
    expect(cell(r, 'Engineering', 'FULL_TIME')).toBe(100);
    expect(cell(r, 'Engineering', 'INTERN')).toBe(0);
    expect(r.split!.total).toBeCloseTo(66.67, 1);
    expect(r.split!.additive).toBeUndefined();

    expect((await run({ ...config, denominator: { field: 'offer.count' } })).error).toBeTruthy();
  });

  it('groups a date by the chosen level and shows empty periods as zero', async () => {
    const r = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.startDate', dateLevel: 'month' });
    expect(r.breakdownKind).toBe('time');
    expect(r.periods!.grain).toBe('month');
    expect(r.breakdown!.length).toBeGreaterThanOrEqual(13);
    expect(r.breakdown!.some((b) => b.value === 0)).toBe(true);
    expect(r.breakdown!.reduce((sum, b) => sum + b.value, 0)).toBe(6);
    const yearly = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.startDate', dateLevel: 'year', splitBy: 'employee.department' });
    expect(yearly.breakdown!.every((b) => /^\d{4}$/.test(b.label))).toBe(true);
    expect(asMap(yearly.split!.columns)).toEqual({ Engineering: 3, Sales: 2, Marketing: 1 });
  });

  it('says whether the bars add up, by period as well as by group', async () => {
    const byMonth = { groupBy: 'employee.startDate', dateLevel: 'month' };
    const counts = await run({ field: 'employee.count', aggregation: 'count', splitBy: 'employee.department', ...byMonth });
    expect(counts).toMatchObject({ breakdownKind: 'time', additive: true });
    expect(counts.sameScale).toBeUndefined();

    const avg = await run({ field: 'offer.baseSalary', aggregation: 'average', groupBy: 'offer.extendedAt', dateLevel: 'month' });
    expect(avg.sameScale).toBe(true);
    expect(avg.additive).toBeUndefined();
    // A month without offers has no average, so it is left out, never drawn as 0.
    expect(avg.breakdown!.every((b) => b.value > 0)).toBe(true);

    const levels = await run({ field: 'employee.level', aggregation: 'distinct_count', groupBy: 'employee.department' });
    expect([levels.additive, levels.sameScale]).toEqual([undefined, undefined]);
  });

  it('marks an average or a rate with nothing behind it, but not a real zero', async () => {
    const none = [{ field: 'offer.baseSalary', operator: 'greater_than', value: 99_000_000 }];
    expect(await run({ field: 'offer.baseSalary', aggregation: 'average', filters: none })).toMatchObject({ formattedValue: '—', noData: true });
    expect((await run({ field: 'offer.baseSalary', aggregation: 'average' })).noData).toBeUndefined();
    expect((await run({ field: 'offer.count', aggregation: 'count', filters: none })).noData).toBeUndefined();
    const rate = { field: 'offer.count', aggregation: 'rate', rateFilters: none };
    const zero = await run(rate);
    expect(zero.error).toBeUndefined();
    expect(zero).toMatchObject({ value: 0 });
    expect(zero.noData).toBeUndefined();
    expect(await run({ ...rate, filters: none })).toMatchObject({ formattedValue: '—', noData: true });
  });

  it('can put the periods in the columns', async () => {
    const r = await run({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', splitBy: 'employee.startDate', dateLevel: 'quarter' });
    const labels = r.split!.columns.map((c) => c.label);
    expect(r.split!.kind).toBe('time');
    expect(labels).toEqual([...labels].sort());
    expect(r.split!.filterKey).toBeUndefined();
  });

  it('applies dashboard filters to the cells', async () => {
    const r = await executeMetric(orgId,
      { field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', splitBy: 'employee.status' },
      undefined, FULL_ACCESS, { filters: [{ field: 'employee.location', values: ['Nairobi'] }] });
    expect(asMap(r.breakdown)).toEqual({ Engineering: 3 });
    expect(asMap(r.split!.columns)).toEqual({ ACTIVE: 2, ON_LEAVE: 1 });
  });

  it('refuses breakdowns that make no sense', async () => {
    const base = { field: 'employee.count', aggregation: 'count' };
    for (const config of [
      { ...base, splitBy: 'employee.department' },
      { ...base, groupBy: 'employee.department', splitBy: 'employee.department' },
      { ...base, dimension: 'department', splitBy: 'employee.department' },
      { ...base, groupBy: 'employee.department', splitBy: 'offer.status' },
      { ...base, groupBy: 'employee.department', splitBy: 'employee.startDate' },
      { ...base, groupBy: 'employee.startDate', splitBy: 'employee.endDate', dateLevel: 'month' },
      { ...base, groupBy: 'employee.startDate' },
    ]) expect((await run(config)).error, JSON.stringify(config)).toBeTruthy();
  });
});
