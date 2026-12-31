import { describe, expect, it } from 'vitest';
import {
  analyticsParams,
  currentFilters,
  describeFilters,
  filterNotes,
  filtersFromQuery,
  orderedDates,
  filtersToQuery,
  filterValuesSchema,
  monthsInRange,
  rangeBound,
  type FilterValues,
} from '../widgets/query';

const NOW = new Date('2026-12-13T12:00:00Z');
const CUSTOM: FilterValues = { preset: 'custom', from: '2026-01-01', to: '2026-06-30', departments: ['Engineering'], months: 6 };

describe('analyticsParams', () => {
  it('builds a KPI query from the dashboard filters', () => {
    expect(Object.fromEntries(analyticsParams('kpi-hires', {}, CUSTOM, NOW)!)).toEqual({
      from: '2026-01-01',
      to: '2026-06-30',
      months: '6',
      department: 'Engineering',
      metric: 'hires',
    });
  });

  it('sends every selected department', () => {
    const q = analyticsParams('chart-pipeline-funnel', {}, { ...CUSTOM, departments: ['Engineering', 'Sales'] }, NOW)!;
    expect(q.getAll('department')).toEqual(['Engineering', 'Sales']);
  });

  it('uses a widget’s own date range but keeps the departments', () => {
    const q = analyticsParams('kpi-attrition', { dateRange: '30d' }, CUSTOM, NOW)!;
    expect(q.get('from')).toBe('2026-11-13');
    expect(q.get('to')).toBe('2026-12-13');
    expect(q.get('months')).toBe('1');
    expect(q.getAll('department')).toEqual(['Engineering']);
  });

  it('sends no dashboard filter for a custom card that opted out', () => {
    const q = analyticsParams('custom-card', { metricKey: 'active-headcount', ignoreFilters: true }, CUSTOM, NOW)!;
    for (const k of ['from', 'to', 'department']) expect(q.has(k)).toBe(false);
    // Only custom cards can opt out.
    expect(analyticsParams('kpi-hires', { ignoreFilters: true }, CUSTOM, NOW)!.has('from')).toBe(true);
  });

  it('carries a custom card’s metric config', () => {
    const metricConfig = { field: 'employee.count' };
    const q = analyticsParams('custom-card', { metricConfig } as never, CUSTOM, NOW)!;
    expect(q.get('metric')).toBe('customCard');
    expect(JSON.parse(q.get('metricConfig')!)).toEqual(metricConfig);
  });

  it('returns null for an unknown widget', () => {
    expect(analyticsParams('nope', {}, CUSTOM, NOW)).toBeNull();
  });
});

describe('filterNotes', () => {
  const badges = (type: string, config = {}) => filterNotes(type, config).map((n) => n.badge);
  it('flags the cards that do not simply follow the filters', () => {
    expect(badges('kpi-hires')).toEqual([]);
    expect(badges('kpi-hires', { dateRange: 'dashboard' })).toEqual([]);
    expect(badges('kpi-hires', { dateRange: '30d' })).toEqual(['Last 30 days']);
    expect(badges('kpi-headcount')).toEqual(['As of today']);
    expect(badges('chart-pipeline-funnel')).toEqual(['All dates']);
    expect(badges('custom-card', { ignoreFilters: true })).toEqual(['Ignores dashboard filters']);
    expect(badges('custom-card')).toEqual([]);
  });
});

describe('filters', () => {
  it('includes the whole last day of a range', () => {
    expect(rangeBound('2026-06-30', 'to')!.toISOString()).toBe('2026-06-30T23:59:59.999Z');
    expect(rangeBound('2026-06-30', 'from')!.toISOString()).toBe('2026-06-30T00:00:00.000Z');
    expect(rangeBound('soon', 'to')).toBeNull();
  });

  it('counts the calendar months in a range', () => {
    expect(monthsInRange('2026-01-01', '2026-06-30')).toBe(6);
    expect(monthsInRange('2025-12-31', '2026-01-01')).toBe(2);
    expect(monthsInRange('2020-01-01', '2026-01-01')).toBe(24);
  });

  it('keeps several departments, and the dates of an older link', () => {
    const two = { ...CUSTOM, departments: ['Engineering', 'Sales'] };
    const q = filtersToQuery(two);
    expect(filtersFromQuery({ ...Object.fromEntries(q), department: q.getAll('department') }, NOW)).toEqual(two);
    expect(filtersFromQuery({ from: '2026-01-01', to: '2026-06-30', months: '6', department: 'Engineering' }, NOW)).toEqual(CUSTOM);
  });

  it('moves a rolling preset with the calendar and keeps a custom range', () => {
    const rolling: FilterValues = { preset: '30d', from: '2026-01-01', to: '2026-01-31', departments: [], months: 1 };
    expect(currentFilters(rolling, NOW)).toMatchObject({ from: '2026-11-13', to: '2026-12-13' });
    expect(currentFilters(CUSTOM, NOW)).toBe(CUSTOM);
  });

  it('round-trips through the export URL', () => {
    const query = Object.fromEntries(filtersToQuery(CUSTOM));
    expect(filtersFromQuery(query, NOW)).toEqual(CUSTOM);
  });

  it('falls back to the last 90 days for a bad URL', () => {
    expect(filtersFromQuery({ preset: 'forever' }, NOW)).toEqual({
      preset: '90d',
      from: '2026-09-14',
      to: '2026-12-13',
      departments: [],
      months: 3,
    });
  });

  it('refuses unknown keys and bad dates', () => {
    expect(filterValuesSchema.safeParse({ ...CUSTOM, extra: 1 }).success).toBe(false);
    expect(filterValuesSchema.safeParse({ ...CUSTOM, from: 'yesterday' }).success).toBe(false);
  });

  it('describes the period a static copy shows', () => {
    expect(describeFilters(CUSTOM)).toBe('1 Jan 2026 to 30 Jun 2026 · Engineering');
    expect(describeFilters({ ...CUSTOM, departments: ['Engineering', 'Sales'] })).toContain('· Engineering, Sales');
    expect(describeFilters(currentFilters({ ...CUSTOM, preset: '90d', departments: [] }, NOW))).toBe(
      'Last 90 days (14 Sep 2026 to 13 Dec 2026)',
    );
  });
});

describe('reversed dates (K9)', () => {
  it('swaps a link whose start date is after its end date', () => {
    expect(orderedDates('2026-12-01', '2026-01-01')).toEqual({ from: '2026-01-01', to: '2026-12-01' });
    expect(orderedDates('2026-01-01', '2026-12-01')).toEqual({ from: '2026-01-01', to: '2026-12-01' });
    expect(orderedDates(null, '2026-12-01')).toEqual({ from: null, to: '2026-12-01' });
  });

  it('reads a reversed custom range from a dashboard link in order', () => {
    const f = filtersFromQuery({ preset: 'custom', from: '2026-12-01', to: '2026-01-01', months: '12' }, NOW);
    expect(f).toMatchObject({ preset: 'custom', from: '2026-01-01', to: '2026-12-01' });
  });
});
