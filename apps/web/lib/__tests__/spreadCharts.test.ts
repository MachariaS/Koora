import { describe, expect, it } from 'vitest';
import type { MetricResult } from '@koora/analytics';
import { chartsFor, resolveVisual } from '@koora/agent/visual';
import { axisTicks, binLabel, correlationText, spreadNote } from '@/components/dashboard/SpreadCharts';
import { withAlpha } from '@/components/dashboard/MoreCharts';
import { analyticsParams, presetToRange } from '@/lib/widgets/query';

const filters = { preset: '12m' as const, ...presetToRange('12m'), departments: [] };
const metricConfig = { field: 'employee.tenureYears', aggregation: 'average' as const, filters: [], rateFilters: [] };
const result = (more: Partial<MetricResult> = {}): MetricResult => ({ value: 3, formattedValue: '3', canSpread: ['histogram', 'box'], ...more });

describe('charts of single values', () => {
  it('asks the server for a spread only when the card draws one', () => {
    const ask = (chart?: 'histogram' | 'bar') => analyticsParams('custom-card', { metricConfig, ...(chart ? { visual: { chart } } : {}) }, filters)!.get('spread');
    expect(ask('histogram')).toBe('histogram');
    expect(ask('bar')).toBeNull();
    expect(ask()).toBeNull();
  });

  it('offers what suits the data, and on a share link only what was sent', () => {
    expect(chartsFor(result())).toEqual(['histogram', 'number']);
    expect(chartsFor(result({ breakdown: [{ label: 'A', value: 3 }] }))).toContain('box');
    expect(chartsFor(result(), { fixed: true })).toEqual(['number']);
    expect(chartsFor(result({ spread: { kind: 'histogram', count: 9 } }), { fixed: true })).toEqual(['histogram', 'number']);
    expect(chartsFor(result({ canSpread: undefined }))).toEqual(['number']);
  });

  it('draws another chart until the spread arrives', () => {
    expect(resolveVisual({ chart: 'histogram' }, result()).chart).toBe('number');
    expect(resolveVisual({ chart: 'histogram' }, result({ spread: { kind: 'histogram', count: 9 } })).chart).toBe('histogram');
  });

  it('writes ranges, axes and notes people can read', () => {
    expect(binLabel({ from: 2, to: 4, count: 6 }, 'number')).toBe('2 to under 4');
    expect(binLabel({ from: 8, to: 10, count: 5, open: 'above' }, 'number')).toBe('8 and above');
    expect(axisTicks(1, 9)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(axisTicks(5, 5).length).toBeGreaterThan(1);
    expect(correlationText(0.05)).toContain('hardly');
    expect(correlationText(-0.8)).toContain('strong');
    expect(spreadNote({ kind: 'box', count: 20, hiddenGroups: 1, boxes: [] })).toContain('1 group under 5 hidden');
    expect(withAlpha('#0D9488', 1)).toBe('#0D9488ff');
  });
});
