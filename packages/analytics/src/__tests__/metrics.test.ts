import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { CUSTOM_CARD_PRESETS, FULL_ACCESS, METRIC_FIELDS, RESTRICTED_FIELD_ERROR, accessForRole, detectAnomalies, executeMetric, visibleFields } from '..';
import { daysAgo, seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

const iso = (d: Date) => d.toISOString();
const asMap = (breakdown?: Array<{ label: string; value: number }>) =>
  Object.fromEntries((breakdown ?? []).map((b) => [b.label, b.value]));

describe('executeMetric validation (no database needed)', () => {
  const run = (config: unknown) => executeMetric('org_none', config);

  it.each([
    ['a config that fails the schema', { field: 'employee.count' }, /Required|Invalid/],
    ['an unknown field', { field: 'employee.salary', aggregation: 'count' }, /Unknown field/],
    ['an aggregation the field does not support', { field: 'employee.count', aggregation: 'sum' }, /not supported/],
    ['a value a built-in list does not have', { field: 'employee.count', aggregation: 'count', filters: [{ field: 'employee.status', operator: 'in', value: ['ACTIVE', 'on leave'] }] }, /has no value "on leave"\. Use one of: ACTIVE/],
    ['a filter on another model', { field: 'employee.count', aggregation: 'count', filters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }] }, /Invalid filter field/],
    ['"between" with one value', { field: 'employee.count', aggregation: 'count', filters: [{ field: 'employee.startDate', operator: 'between', value: ['2026-01-01'] }] }, /two values/],
    ['"contains" on a non-text field', { field: 'employee.count', aggregation: 'count', filters: [{ field: 'employee.status', operator: 'contains', value: 'ACT' }] }, /only supported for text/],
    ['a rate filter on another model', { field: 'employee.count', aggregation: 'rate', rateFilters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }] }, /Invalid rate filter/],
    ['a bad rate filter value', { field: 'employee.count', aggregation: 'rate', rateFilters: [{ field: 'employee.startDate', operator: 'between', value: 'x' }] }, /two values/],
    ['a groupBy that is not groupable', { field: 'employee.count', aggregation: 'count', groupBy: 'employee.startDate' }, /Invalid groupBy/],
    ['a dateField that is not a date', { field: 'employee.count', aggregation: 'count', dateField: 'employee.department' }, /Invalid date field/],
    ['a custom window without dates', { field: 'employee.count', aggregation: 'count', dateField: 'employee.startDate', dateWindow: 'custom' }, /requires valid dateFrom/],
    ['a target comparison without a target', { field: 'employee.count', aggregation: 'count', comparison: { type: 'target' } }, /requires a target/],
    ['a previous-period comparison without a dateField', { field: 'employee.count', aggregation: 'count', comparison: { type: 'previous_period' } }, /requires a dateField/],
    ['a ratio without a denominator', { field: 'employee.count', aggregation: 'ratio' }, /needs a denominator/],
    ['a ratio over an unknown denominator', { field: 'employee.count', aggregation: 'ratio', denominator: { field: 'employee.salary' } }, /Unknown denominator field/],
    ['a ratio whose top aggregation does not fit', { field: 'employee.count', aggregation: 'ratio', measure: 'sum', denominator: { field: 'employee.count' } }, /not supported/],
    ['a denominator filter on another model', { field: 'employee.count', aggregation: 'ratio', denominator: { field: 'employee.count', filters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }] } }, /Invalid denominator filter/],
    ['a denominator date field on another model', { field: 'employee.count', aggregation: 'ratio', denominator: { field: 'employee.count', dateField: 'offer.extendedAt' } }, /Invalid denominator date field/],
    ['a breakdown of a ratio across two datasets', { field: 'application.count', aggregation: 'ratio', groupBy: 'application.status', denominator: { field: 'pipelineRole.count' } }, /only be broken down by a shared dimension/],
    ['a distinct count of a field that cannot be grouped', { field: 'employee.startDate', aggregation: 'distinct_count' }, /not supported/],
    ['a previous-period comparison over all time', { field: 'employee.count', aggregation: 'count', dateField: 'employee.startDate', dateWindow: 'all_time', comparison: { type: 'previous_period' } }, /requires a dateWindow/],
  ])('rejects %s', async (_name, config, message) => {
    const result = await run(config);
    expect(result.value).toBeNull();
    expect(result.formattedValue).toBe('—');
    expect(result.error).toMatch(message);
  });
});

describe('restricted fields (F3.6)', () => {
  it('marks salary restricted and hides it from members', () => {
    expect(METRIC_FIELDS['offer.baseSalary']!.restricted).toBe(true);
    expect(visibleFields(METRIC_FIELDS, accessForRole('MEMBER'))['offer.baseSalary']).toBeUndefined();
    expect(visibleFields(METRIC_FIELDS, accessForRole('OWNER'))['offer.baseSalary']).toBeDefined();
    expect(accessForRole(undefined).restricted).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('executeMetric against fixture data', () => {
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

  describe('every measurable field in the registry', () => {
    // Expected values for each [field, aggregation] the registry allows.
    const expected: Record<string, Record<string, number>> = {
      'employee.count': { count: 6, rate: 100 },
      'employee.headcount': { count: 5 },
      'pipelineRole.count': { count: 4, rate: 100 },
      'application.count': { count: 5, rate: 100 },
      'offer.count': { count: 4, rate: 100 },
      // 1.1, 0, 0.5, 0.8, 0.1 and 0 years.
      'employee.tenureYears': { average: 2.5 / 6, min: 0, max: 1.1 },
      'pipelineRole.daysToFill': { average: 27.5, min: 20, max: 35 },
      'offer.baseSalary': { sum: 390_000, average: 97_500, min: 80_000, max: 120_000 },
    };

    // distinct_count is checked against the groupable fields below.
    const measurable = Object.entries(METRIC_FIELDS).filter(([, f]) => f.aggregations.some((a) => a !== 'distinct_count'));

    it('has an expectation for every measurable field', () => {
      expect(Object.keys(expected).sort()).toEqual(measurable.map(([k]) => k).sort());
    });

    for (const [key, field] of measurable) {
      for (const aggregation of field.aggregations.filter((a) => a !== 'distinct_count')) {
        it(`${key} · ${aggregation}`, async () => {
          const result = await run({ field: key, aggregation });
          expect(result.error).toBeUndefined();
          expect(result.value).toBeCloseTo(expected[key]![aggregation]!, 8);
        });
      }
    }
  });

  describe('every groupable field in the registry', () => {
    const expected: Record<string, Record<string, number>> = {
      'employee.department': { Engineering: 3, Sales: 2, Marketing: 1 },
      'employee.level': { L3: 2, L2: 1, L4: 1, L1: 1 },
      'employee.location': { Nairobi: 3, Remote: 2, Lagos: 1 },
      'employee.employmentType': { FULL_TIME: 3, PART_TIME: 1, CONTRACTOR: 1, INTERN: 1 },
      'employee.status': { ACTIVE: 4, INACTIVE: 1, ON_LEAVE: 1 },
      'pipelineRole.status': { OPEN: 1, FILLED: 2, CLOSED: 1 },
      'pipelineRole.department': { Engineering: 2, Sales: 2 },
      'application.stage': { Applied: 2, Offer: 2, Interview: 1 },
      'application.status': { ACTIVE: 2, HIRED: 2, REJECTED: 1 },
      'application.source': { LinkedIn: 3, Referral: 2 },
      'offer.status': { ACCEPTED: 2, DECLINED: 1, PENDING: 1 },
    };

    const groupable = Object.entries(METRIC_FIELDS).filter(([, f]) => f.groupable);

    it('has an expectation for every groupable field', () => {
      expect(Object.keys(expected).sort()).toEqual(groupable.map(([k]) => k).sort());
    });

    for (const [key, field] of groupable) {
      it(`count grouped by ${key}`, async () => {
        const result = await run({ field: `${field.model}.count`, aggregation: 'count', groupBy: key });
        expect(result.error).toBeUndefined();
        expect(asMap(result.breakdown)).toEqual(expected[key]);
        // Largest group first.
        const values = result.breakdown!.map((b) => b.value);
        expect(values).toEqual([...values].sort((a, b) => b - a));
      });

      it(`distinct count of ${key}`, async () => {
        const result = await run({ field: key, aggregation: 'distinct_count' });
        expect(result.error).toBeUndefined();
        // Empty values are not a value of their own.
        expect(result.value).toBe(Object.keys(expected[key]!).length);
      });
    }
  });

  it('counts distinct values per group', async () => {
    const result = await run({ field: 'employee.level', aggregation: 'distinct_count', groupBy: 'employee.department' });
    expect(result.value).toBe(4);
    expect(asMap(result.breakdown)).toEqual({ Engineering: 2, Sales: 2, Marketing: 1 });
  });

  describe('ratios', () => {
    it('divides two parts of one dataset, overall and per group', async () => {
      const config = {
        field: 'employee.count',
        aggregation: 'ratio',
        filters: [{ field: 'employee.status', operator: 'equals', value: 'INACTIVE' }],
        denominator: { field: 'employee.count' },
        percent: true,
      };
      expect(await run(config)).toMatchObject({ value: 16.67, formattedValue: '16.67%' });

      const grouped = await run({ ...config, groupBy: 'employee.department' });
      expect(grouped.breakdown?.[0]).toEqual({ label: 'Sales', value: 50 });
      expect(asMap(grouped.breakdown)).toEqual({ Sales: 50, Engineering: 0, Marketing: 0 });
    });

    it('divides across datasets', async () => {
      const result = await run({
        field: 'offer.baseSalary',
        aggregation: 'ratio',
        measure: 'sum',
        filters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }],
        denominator: { field: 'employee.count', filters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }] },
      });
      // 220,000 accepted salary over 4 active people.
      expect(result).toMatchObject({ value: 55_000, formattedValue: '55,000' });
    });

    it('shows a dash, not an error, when the bottom is zero', async () => {
      const result = await run({
        field: 'application.count',
        aggregation: 'ratio',
        denominator: { field: 'pipelineRole.count', filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'ON_HOLD' }] },
      });
      expect(result.error).toBeUndefined();
      expect(result).toMatchObject({ value: null, formattedValue: '—' });
    });

    it('windows only the top unless the bottom names a date field, and compares periods', async () => {
      const config = {
        field: 'offer.count',
        aggregation: 'ratio',
        dateField: 'offer.extendedAt',
        dateWindow: 'last_30',
        denominator: { field: 'offer.count' },
        comparison: { type: 'previous_period' },
      };
      // 3 offers in the last 30 days over all 4; 1 in the 30 before.
      expect(await run(config)).toMatchObject({
        value: 0.75,
        comparison: { type: 'previous_period', previousValue: 0.25, changePercent: 200, direction: 'up' },
      });

      const both = await run({ ...config, comparison: undefined, denominator: { field: 'offer.count', dateField: 'offer.extendedAt' } });
      expect(both.value).toBe(1);
    });
  });

  it('runs every custom card preset', async () => {
    const results = Object.fromEntries(
      await Promise.all(Object.entries(CUSTOM_CARD_PRESETS).map(async ([k, p]) => [k, await run(p.config)] as const)),
    );

    expect(results['active-headcount']).toMatchObject({ value: 5, formattedValue: '5' });
    expect(asMap(results['headcount-by-level']!.breakdown)).toEqual({ L3: 2, L4: 1, L1: 1 });
    expect(results['avg-accepted-offer-salary']).toMatchObject({ value: 110_000, formattedValue: '$110,000' });
    expect(results['offer-acceptance-rate']).toMatchObject({ value: 50, formattedValue: '50%' });
    // 1 leaver in the last year over an average of 1 person then and 5 now.
    expect(results['attrition-rate-12m']).toMatchObject({ value: 33.33, formattedValue: '33.33%' });
    // 2 active applications over 1 open role; the noise org's open role must not count.
    expect(results['applications-per-open-role']).toMatchObject({ value: 2, formattedValue: '2' });
    // 2 hires in the last 30 days against 1 in the 30 before.
    expect(results['recent-hires-30d']).toMatchObject({
      value: 2,
      comparison: { type: 'previous_period', previousValue: 1, changePercent: 100, direction: 'up' },
    });
  });

  it('computes a rate with a numerator filter, overall and per group', async () => {
    const rateFilters = [{ field: 'employee.status', operator: 'equals', value: 'INACTIVE' }];
    expect(await run({ field: 'employee.count', aggregation: 'rate', rateFilters })).toMatchObject({ value: 16.67, formattedValue: '16.67%' });

    const grouped = await run({ field: 'employee.count', aggregation: 'rate', rateFilters, groupBy: 'employee.department' });
    expect(grouped.breakdown?.[0]).toEqual({ label: 'Sales', value: 50 });
    expect(asMap(grouped.breakdown)).toEqual({ Sales: 50, Engineering: 0, Marketing: 0 });
  });

  it('sums salary per group', async () => {
    const result = await run({ field: 'offer.baseSalary', aggregation: 'sum', groupBy: 'offer.status' });
    expect(result.breakdown).toEqual([
      { label: 'ACCEPTED', value: 220_000 },
      { label: 'DECLINED', value: 90_000 },
      { label: 'PENDING', value: 80_000 },
    ]);
    expect(result.formattedValue).toBe('$390,000');
  });

  it.each([
    ['equals', { field: 'employee.department', operator: 'equals', value: 'Sales' }, 2],
    ['not_equals', { field: 'employee.status', operator: 'not_equals', value: 'ACTIVE' }, 2],
    ['in', { field: 'employee.employmentType', operator: 'in', value: ['FULL_TIME', 'PART_TIME'] }, 4],
    ['not_in', { field: 'employee.location', operator: 'not_in', value: ['Nairobi', 'Remote'] }, 1],
    ['contains (case-insensitive)', { field: 'employee.location', operator: 'contains', value: 'nai' }, 3],
    ['greater_than a date', { field: 'employee.startDate', operator: 'greater_than', value: iso(daysAgo(50)) }, 3],
    ['less_than a date', { field: 'employee.startDate', operator: 'less_than', value: iso(daysAgo(50)) }, 3],
    ['between dates', { field: 'employee.startDate', operator: 'between', value: [iso(daysAgo(250)), iso(daysAgo(30))] }, 2],
    ['is_null', { field: 'employee.level', operator: 'is_null' }, 1],
    ['is_not_null', { field: 'employee.endDate', operator: 'is_not_null' }, 1],
    ['greater_than a number', { field: 'offer.baseSalary', operator: 'greater_than', value: 95_000 }, 2, 'offer.count'],
    ['in on dates', { field: 'employee.startDate', operator: 'in', value: [] }, 0],
  ])('filters with %s', async (_name, filter, count, field = 'employee.count') => {
    const result = await run({ field, aggregation: 'count', filters: [filter] });
    expect(result.error).toBeUndefined();
    expect(result.value).toBe(count);
  });

  it('applies relative, yearly and custom date windows', async () => {
    const base = { field: 'pipelineRole.count', aggregation: 'count', dateField: 'pipelineRole.openedAt' };
    expect((await run({ ...base, dateWindow: 'last_7' })).value).toBe(0);
    expect((await run({ ...base, dateWindow: 'last_30' })).value).toBe(1);
    expect((await run({ ...base, dateWindow: 'last_90' })).value).toBe(3);
    expect((await run({ ...base, dateWindow: 'last_365' })).value).toBe(4);
    expect((await run({ ...base, dateWindow: 'all_time' })).value).toBe(4);
    expect((await run({ ...base, dateWindow: 'custom', dateFrom: iso(daysAgo(60)), dateTo: iso(daysAgo(40)) })).value).toBe(2);

    const thisYear = await run({ ...base, dateWindow: 'this_year' });
    expect(thisYear.error).toBeUndefined();
    expect(thisYear.value).toBeGreaterThanOrEqual(0);
  });

  it('compares against a target and against the previous period', async () => {
    expect((await run({ field: 'employee.count', aggregation: 'count', comparison: { type: 'target', target: 4 } })).comparison)
      .toEqual({ type: 'target', previousValue: 4, changePercent: 50, direction: 'up' });

    expect((await run({ field: 'employee.count', aggregation: 'count', comparison: { type: 'target', target: 6 } })).comparison?.direction)
      .toBe('flat');

    // Roles opened in the last 30 days (1) against the 30 before (2).
    expect((await run({
      field: 'pipelineRole.count', aggregation: 'count', dateField: 'pipelineRole.openedAt', dateWindow: 'last_30',
      comparison: { type: 'previous_period' },
    })).comparison).toEqual({ type: 'previous_period', previousValue: 2, changePercent: -50, direction: 'down' });

    // One offer in each 7-day period: no change.
    expect((await run({
      field: 'offer.count', aggregation: 'count', dateField: 'offer.extendedAt', dateWindow: 'last_7',
      comparison: { type: 'previous_period' },
    })).comparison).toMatchObject({ previousValue: 1, changePercent: 0, direction: 'flat' });

    // Nothing in the previous period: any value counts as +100%.
    expect((await run({
      field: 'employee.count', aggregation: 'count', dateField: 'employee.endDate', dateWindow: 'last_30',
      comparison: { type: 'previous_period' },
    })).comparison).toMatchObject({ previousValue: 0, changePercent: 100, direction: 'up' });
  });

  it('reads restricted fields only with full access (F3.6)', async () => {
    const salary = { field: 'offer.baseSalary', aggregation: 'average' };
    const member = await executeMetric(orgId, salary);
    expect(member.value).toBeNull();
    expect(member.error).toBe(RESTRICTED_FIELD_ERROR);
    // A restricted field used only as a filter is refused too.
    const filtered = await executeMetric(orgId, {
      field: 'offer.count', aggregation: 'count', filters: [{ field: 'offer.baseSalary', operator: 'greater_than', value: 95_000 }],
    });
    expect(filtered.error).toBe(RESTRICTED_FIELD_ERROR);
    expect((await executeMetric(orgId, salary, undefined, accessForRole('ADMIN'))).value).toBe(97_500);
    expect((await executeMetric(orgId, salary, undefined, accessForRole('MEMBER'))).error).toBe(RESTRICTED_FIELD_ERROR);
    expect((await executeMetric(orgId, { field: 'offer.count', aggregation: 'count' })).value).toBe(4);
  });

  it('never counts another organisation’s rows', async () => {
    expect((await run({ field: 'application.count', aggregation: 'count' })).value).toBe(5);
    expect((await run({ field: 'offer.baseSalary', aggregation: 'max' })).value).toBe(120_000);
    expect((await executeMetric(noiseOrgId, { field: 'employee.count', aggregation: 'count' })).value).toBe(1);
  });

  describe('detectAnomalies', () => {
    const rolesOpened = {
      key: 'roles-opened',
      label: 'Roles opened',
      config: { field: 'pipelineRole.count', aggregation: 'count' as const, filters: [], rateFilters: [], dateField: 'pipelineRole.openedAt', dateWindow: 'last_30' as const },
    };
    const notScannable = {
      key: 'all-roles',
      label: 'All roles',
      config: { field: 'pipelineRole.count', aggregation: 'count' as const, filters: [], rateFilters: [] },
    };

    it('reports presets and extra cards that moved past the threshold, biggest first', async () => {
      const anomalies = await detectAnomalies(orgId, [rolesOpened, notScannable]);
      expect(anomalies.map((a) => [a.key, a.changePercent, a.direction])).toEqual([
        ['recent-hires-30d', 100, 'up'],
        // 1 leaver in the last year against none the year before.
        ['attrition-rate-12m', 100, 'up'],
        ['roles-opened', -50, 'down'],
      ]);
    });

    it('respects a custom threshold', async () => {
      const anomalies = await detectAnomalies(orgId, [rolesOpened], 60);
      expect(anomalies.map((a) => a.key)).toEqual(['recent-hires-30d', 'attrition-rate-12m']);
    });
  });
});
