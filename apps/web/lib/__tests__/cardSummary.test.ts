import { describe, expect, it } from 'vitest';
import type { ChangeItem } from '@koora/agent/layout';
import type { MetricConfig } from '@koora/analytics';
import { cardSummary, changeSummary, soleCard } from '../widgets/cardSummary';
import { CLIENT_METRIC_FIELDS as fields } from '../widgets/metricFieldOptions';
import type { WidgetConfig } from '../widgets/registry';

const metric = (m: Partial<MetricConfig>): WidgetConfig => ({
  ignoreFilters: true,
  metricConfig: { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], ...m },
});
const exits = metric({
  groupBy: 'employee.department',
  splitBy: 'employee.location',
  filters: [{ field: 'employee.employmentType', operator: 'in', value: ['FULL_TIME', 'PART_TIME'] }],
  dateField: 'employee.endDate',
  dateWindow: 'last_365',
});
const asMap = (config: WidgetConfig) => Object.fromEntries(cardSummary(config, fields).map((l) => [l.label, l.value]));

describe('cardSummary (D3.1)', () => {
  it('names every part of the card in the builder’s words', () => {
    expect(asMap(exits)).toEqual({
      Value: 'Employee count',
      'Break down by': 'Department',
      'Then by': 'Location',
      Filters: 'Employment type is one of FULL_TIME, PART_TIME',
      Period: 'Last 365 days, by End date',
      Chart: 'Stacked',
    });
  });

  it('says when the dashboard’s dates replace the period', () => {
    expect(asMap({ ...exits, ignoreFilters: false }).Period).toMatch(/unless the dashboard sets dates/);
  });

  it('shows the chart that is drawn, not one the metric cannot use', () => {
    const config = { ...metric({ groupBy: 'employee.department' }), visual: { chart: 'stacked' as const } };
    expect(asMap(config).Chart).toBe('Bars');
  });

  it('keeps the two sides of a ratio and of a rate apart', () => {
    const ratio = asMap(
      metric({
        aggregation: 'ratio',
        denominator: { field: 'pipelineRole.count', aggregation: 'count', filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'OPEN' }] },
        percent: true,
      }),
    );
    expect(ratio.Value).toBe('Employee count ÷ Open role count, as %');
    expect(ratio.Filters).toBe('divided by those where Role status is OPEN');
    const rate = asMap(metric({ aggregation: 'rate', rateFilters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }] }));
    expect(rate.Filters).toBe('counted as a match when Employee status is ACTIVE');
  });

  it('falls back to the key of a field it does not know', () => {
    expect(asMap(metric({ groupBy: 'custom:abc' }))['Break down by']).toBe('custom:abc');
  });

  it('marks what an edit changed, added and took away', () => {
    const monthly = metric({ ...exits.metricConfig, groupBy: 'employee.endDate', dateLevel: 'month', splitBy: undefined });
    const lines = changeSummary(exits, monthly, fields);
    expect(lines.find((l) => l.label === 'Break down by')).toEqual({ label: 'Break down by', value: 'End date, by month', before: 'Department' });
    expect(lines.find((l) => l.label === 'Then by')).toEqual({ label: 'Then by', value: 'None', before: 'Location' });
    expect(lines.find((l) => l.label === 'Filters')?.before).toBeUndefined();
  });
});

describe('soleCard', () => {
  const w = (id: string, config: WidgetConfig = exits, widgetType = 'custom-card', y = 0) => ({ id, widgetType, x: 0, y, w: 3, h: 3, config });
  const add = (id: string): ChangeItem => ({ id: `add:${id}`, kind: 'add', widget: w(id) });
  const moved: ChangeItem = { id: 'update:m', kind: 'update', before: w('m'), after: w('m', exits, 'custom-card', 4) };
  const removed: ChangeItem = { id: 'remove:r', kind: 'remove', widget: w('r') };

  it('finds the one card, with the moves that make room for it but never a removal', () => {
    expect(soleCard([add('a'), moved, removed])).toEqual({ widget: w('a'), itemIds: ['add:a', 'update:m'] });
  });

  it('finds none for several cards, only moves, or a built-in widget', () => {
    expect(soleCard([add('a'), add('b')])).toBeNull();
    expect(soleCard([moved])).toBeNull();
    expect(soleCard([{ id: 'add:k', kind: 'add', widget: w('k', {}, 'kpi-hires') }])).toBeNull();
  });
});
