import { describe, expect, it } from 'vitest';
import {
  analyticsParams,
  currentFilters,
  describeFilters,
  filtersFromQuery,
  filtersToQuery,
  filterValuesSchema,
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

  it('uses a widget’s own date range instead of the filters', () => {
    const q = analyticsParams('kpi-attrition', { dateRange: '30d' }, CUSTOM, NOW)!;
    expect(q.get('from')).toBe('2026-11-13');
    expect(q.get('to')).toBe('2026-12-13');
    expect(q.has('department')).toBe(false);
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

describe('filters', () => {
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
    expect(describeFilters(currentFilters({ ...CUSTOM, preset: '90d', departments: [] }, NOW))).toBe(
      'Last 90 days (14 Sep 2026 to 13 Dec 2026)',
    );
  });
});
