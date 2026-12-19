import { describe, expect, it } from 'vitest';
import { METRIC_FIELDS, type MetricConfig } from '@koora/analytics';
import { applyMetricChanges, type MetricChanges } from '../metricChanges';

const base = (m: Partial<MetricConfig> = {}): MetricConfig => ({ field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], ...m });
const change = (config: MetricConfig, changes: MetricChanges) => applyMetricChanges(config, changes, METRIC_FIELDS);
const status = (value: string) => ({ field: 'employee.status', operator: 'equals' as const, value });
const type = (value: string) => ({ field: 'employee.employmentType', operator: 'equals' as const, value });

describe('applyMetricChanges (D3.1)', () => {
  it('"make it monthly" keeps the rest of the card and leaves the original alone', () => {
    const card = base({ groupBy: 'employee.department', filters: [status('INACTIVE')], dateField: 'employee.endDate', dateWindow: 'last_365' });
    const copy = structuredClone(card);
    const { config, notes } = change(card, { groupBy: 'employee.endDate', dateLevel: 'month', splitBy: 'employee.department' });
    expect(config).toEqual({ ...card, groupBy: 'employee.endDate', dateLevel: 'month', splitBy: 'employee.department' });
    expect(notes).toEqual([]);
    expect(card).toEqual(copy);
  });

  it('removes breakdowns and what depended on them', () => {
    const card = base({ groupBy: 'employee.startDate', dateLevel: 'month', splitBy: 'employee.department' });
    expect(change(card, { groupBy: null }).config).toEqual(base());
    expect(change(card, { groupBy: 'employee.level' }).config).not.toHaveProperty('dateLevel');
  });

  it('swaps a field breakdown for a shared dimension', () => {
    expect(change(base({ groupBy: 'employee.level' }), { dimension: 'department' }).config).toEqual(base({ dimension: 'department' }));
  });

  it('refuses changes that would silently do nothing', () => {
    const card = base({ groupBy: 'employee.department' });
    expect(() => change(card, { dateLevel: 'month' })).toThrow(/breakdown is a date/);
    expect(() => change(card, { groupBy: 'employee.startDate' })).toThrow(/also set dateLevel/);
    expect(() => change(card, { groupBy: 'employee.level', dimension: 'department' })).toThrow(/not both/);
    expect(() => change(card, { dateWindow: 'last_90' })).toThrow(/needs a dateField/);
    expect(() => change(card, { dateFrom: '2026-10-01' })).toThrow(/custom/);
    expect(() => change(card, { removeFiltersOn: ['employee.status'] })).toThrow(/no filter/);
    expect(() => change(card, { addFilters: [type('A'), type('B')] })).toThrow(/one filter per field/);
    expect(() => change(card, { groupBy: 'employee.nope' })).toThrow(/Unknown field/);
    expect(() => change(card, { field: 'offer.count' })).toThrow(/another dataset/);
    expect(() => change(card, { addFilters: [{ field: 'offer.status', operator: 'equals', value: 'PENDING' }] })).toThrow(/another dataset/);
  });

  it('sets a quarter, then drops its dates and the comparison with the period', () => {
    const q4 = change(base(), { dateField: 'employee.startDate', dateWindow: 'custom', dateFrom: '2026-10-01', dateTo: '2026-12-31' }).config;
    expect(q4).toMatchObject({ dateWindow: 'custom', dateFrom: '2026-10-01', dateTo: '2026-12-31' });
    expect(change(q4, { dateWindow: 'last_90' }).config).not.toHaveProperty('dateFrom');
    const { config, notes } = change({ ...q4, comparison: { type: 'previous_period' } }, { dateField: null });
    expect(config).toEqual(base());
    expect(notes).toHaveLength(1);
  });

  it('replaces a filter on the same field and removes one by field', () => {
    const { config } = change(base({ filters: [type('INTERN'), status('ACTIVE')] }), { addFilters: [type('FULL_TIME')] });
    expect(config.filters).toEqual([status('ACTIVE'), type('FULL_TIME')]);
    expect(change(config, { removeFiltersOn: ['employee.status'] }).config.filters).toEqual([type('FULL_TIME')]);
  });

  it('filters both sides of a ratio, but not with what makes the top the top', () => {
    const ratio = base({ aggregation: 'ratio', measure: 'count', filters: [status('INACTIVE')], denominator: { field: 'employee.count', aggregation: 'count', filters: [] } });
    const both = change(ratio, { addFilters: [type('FULL_TIME')] });
    expect(both.config.filters).toContainEqual(type('FULL_TIME'));
    expect(both.config.denominator!.filters).toEqual([type('FULL_TIME')]);
    expect(both.notes).toEqual([]);
    const top = change(ratio, { addFilters: [status('ON_LEAVE')] });
    expect(top.config.denominator!.filters).toEqual([]);
    expect(top.notes[0]).toMatch(/top of the ratio only/);
  });

  it('keeps what decides a rate in its numerator', () => {
    const rate = base({ aggregation: 'rate', rateFilters: [status('ACTIVE')] });
    const { config } = change(rate, { addFilters: [status('ON_LEAVE'), type('FULL_TIME')] });
    expect(config.rateFilters).toEqual([status('ON_LEAVE')]);
    expect(config.filters).toEqual([type('FULL_TIME')]);
  });
});
