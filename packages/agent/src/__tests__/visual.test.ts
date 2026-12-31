import { describe, expect, it } from 'vitest';
import { CUSTOM_CARD_PRESETS } from '@koora/analytics';
import { chartUnavailable, chartsFor, compactVisual, formatVisualValue, OTHER_COLOR, PRESETS_WITH_BREAKDOWN, recommendedChart, resolveVisual, visualSpecSchema } from '../visual';

const groups = [8, 7, 6, 5, 4, 3, 2].map((value, i) => ({ label: `Team ${10 - i}`, value }));
const periods = Array.from({ length: 30 }, (_, i) => ({ label: `P${String(i).padStart(2, '0')}`, value: i }));

describe('visual spec', () => {
  it('keeps the original look when a card has no settings', () => {
    const bars = resolveVisual(undefined, { breakdown: groups });
    expect(bars).toMatchObject({ chart: 'bar', points: groups.slice(0, 6), leftOut: '1 more not shown', showTotal: true, showValues: true });
    const time = resolveVisual(undefined, { breakdown: periods, breakdownKind: 'time' });
    expect(time).toMatchObject({ chart: 'column', points: periods.slice(-24), leftOut: 'Latest 24 of 30 periods', showValues: false });
    expect(resolveVisual(undefined, {})).toMatchObject({ chart: 'number', points: [], leftOut: null, showTotal: true });
  });

  it('orders and limits groups without touching the result', () => {
    const before = structuredClone(groups);
    expect(resolveVisual({ sort: 'smallest', limit: 2 }, { breakdown: groups }).points.map((p) => p.value)).toEqual([2, 3]);
    expect(resolveVisual({ sort: 'name', limit: 2 }, { breakdown: groups }).points.map((p) => p.label)).toEqual(['Team 4', 'Team 5']);
    expect(resolveVisual({ limit: 50 }, { breakdown: groups }).leftOut).toBeNull();
    expect(groups).toEqual(before);
  });

  it('keeps periods in time order whatever the sort', () => {
    const { points } = resolveVisual({ chart: 'line', sort: 'largest', limit: 3 }, { breakdown: periods, breakdownKind: 'time' });
    expect(points.map((p) => p.value)).toEqual([27, 28, 29]);
  });

  it('falls back when the data cannot support the chart', () => {
    expect(resolveVisual({ chart: 'line' }, { breakdown: groups }).chart).toBe('bar');
    expect(resolveVisual({ chart: 'column', showTotal: false }, {})).toMatchObject({ chart: 'number', showTotal: true });
    expect(resolveVisual({ chart: 'number', showTotal: false }, { breakdown: groups })).toMatchObject({ showTotal: true, leftOut: null });
    expect(resolveVisual({ chart: 'hologram' }, { breakdown: groups }).chart).toBe('bar');
  });

  it('offers parts of a whole only for values that add up to one', () => {
    expect(chartsFor({ breakdown: groups, additive: true })).toEqual(['bar', 'column', 'donut', 'share', 'treemap', 'funnel', 'number']);
    expect(chartsFor({ breakdown: groups })).toEqual(['bar', 'column', 'number']);
    expect(chartsFor({ breakdown: [{ label: 'A', value: -1 }, { label: 'B', value: 2 }], additive: true })).not.toContain('donut');
    expect(chartsFor({ breakdown: groups })).not.toContain('funnel');
    expect(chartsFor({ breakdown: periods, breakdownKind: 'time', additive: true })).not.toContain('treemap');
    expect(chartsFor({ breakdown: periods, breakdownKind: 'time', additive: true })).toEqual(['column', 'line', 'area', 'bar', 'number']);
    expect(chartsFor({})).toEqual(['number']);
    expect(resolveVisual({ chart: 'donut' }, { breakdown: groups }).chart).toBe('bar');
    expect(resolveVisual({ chart: 'area' }, { breakdown: groups }).chart).toBe('bar');
  });

  it('folds small parts into Other without losing any of the total', () => {
    const { points, leftOut } = resolveVisual({ chart: 'donut', limit: 2 }, { breakdown: groups, additive: true });
    expect(points).toHaveLength(6);
    expect(points[5]).toEqual({ label: 'Other (2)', value: 5, other: true });
    expect(points.reduce((n, p) => n + p.value, 0)).toBe(groups.reduce((n, g) => n + g.value, 0));
    expect(leftOut).toBeNull();
    // Six groups are all named: an "Other" of one would hide a name for nothing.
    expect(resolveVisual({ chart: 'share' }, { breakdown: groups.slice(0, 6), additive: true }).points.some((p) => p.other)).toBe(false);
  });

  it('saves only what differs from the defaults', () => {
    expect(compactVisual({ chart: 'auto', sort: 'largest', color: 'teal', showTotal: true })).toBeUndefined();
    expect(compactVisual({ chart: 'line', color: 'blue', showTotal: false })).toEqual({ chart: 'line', color: 'blue', showTotal: false });
    expect(compactVisual('nonsense')).toBeUndefined();
    expect(visualSpecSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(visualSpecSchema.safeParse({ limit: 51 }).success).toBe(false);
  });

  it('writes values in the metric’s unit', () => {
    expect(formatVisualValue(1234567, 'currency')).toBe('$1,234,567');
    expect(formatVisualValue(1234567, 'currency', true)).toBe('$1.2M');
    expect(formatVisualValue(12.345, 'percent')).toBe('12.35%');
    expect(formatVisualValue(9500, 'number', true)).toBe('9,500');
  });

  it('knows which presets have a breakdown', () => {
    const grouped = Object.entries(CUSTOM_CARD_PRESETS).filter(([, p]) => p.config.groupBy || p.config.dimension).map(([k]) => k);
    expect([...PRESETS_WITH_BREAKDOWN].sort()).toEqual(grouped.sort());
  });
});

describe('step 1 charts (F11)', () => {
  it('draws a gauge only for a single number with a target', () => {
    expect(chartsFor({}, { target: true })).toEqual(['gauge', 'number']);
    expect(chartsFor({})).toEqual(['number']);
    expect(resolveVisual({ chart: 'gauge' }, {}, { target: true })).toMatchObject({ chart: 'gauge', points: [], showTotal: false });
    expect(resolveVisual({ chart: 'gauge' }, {}).chart).toBe('number');
    expect(resolveVisual({ chart: 'gauge' }, { breakdown: groups }, { target: true }).chart).toBe('bar');
    expect(chartUnavailable('gauge', { rows: 'none', columns: 'none', additive: true })).toMatch(/target/);
    expect(chartUnavailable('gauge', { rows: 'group', columns: 'none', additive: true, target: true })).toMatch(/single number/);
  });

  it('keeps every part of a treemap, naming twelve by default', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ label: `T${i}`, value: 15 - i }));
    const { chart, points, leftOut } = resolveVisual({ chart: 'treemap' }, { breakdown: many, additive: true });
    expect(chart).toBe('treemap');
    expect(points).toHaveLength(13);
    expect(points.at(-1)).toEqual({ label: 'Other (3)', value: 6, other: true });
    expect(points.reduce((n, p) => n + p.value, 0)).toBe(many.reduce((n, g) => n + g.value, 0));
    expect(leftOut).toBeNull();
    expect(resolveVisual({ chart: 'treemap', limit: 20 }, { breakdown: many, additive: true }).points).toHaveLength(15);
  });

  it('runs a funnel largest first and refuses averages', () => {
    const stages = [{ label: 'Offer', value: 4 }, { label: 'Applied', value: 40 }, { label: 'Interview', value: 12 }];
    const funnel = resolveVisual({ chart: 'funnel' }, { breakdown: stages, additive: true });
    expect(funnel).toMatchObject({ chart: 'funnel', showValues: true });
    expect(funnel.points.map((p) => p.label)).toEqual(['Applied', 'Interview', 'Offer']);
    expect(resolveVisual({ chart: 'funnel' }, { breakdown: stages }).chart).toBe('bar');
    expect(chartUnavailable('funnel', { rows: 'group', columns: 'none', additive: false })).toMatch(/how many reach each stage/);
  });
});

describe('a second breakdown', () => {
  // Seven levels, A the largest, over two departments.
  const names = ['G', 'F', 'E', 'D', 'C', 'B', 'A'];
  const cells = names.flatMap((column, i) => [
    { row: 'Sales', column, value: i + 1 },
    { row: 'Legal', column, value: 1 },
  ]);
  const columns = names.map((label, i) => ({ label, value: i + 2 })).reverse();
  const result = {
    breakdown: [{ label: 'Sales', value: 28 }, { label: 'Legal', value: 7 }],
    additive: true as const,
    split: { columns, cells, total: 35, additive: true as const },
  };

  it('names five colours and adds the rest up, so every row still reaches its total', () => {
    const { chart, split } = resolveVisual(undefined, result);
    expect(chart).toBe('stacked');
    expect(split!.series.map((s) => s.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'Other (2)']);
    expect(split!.series.at(-1)).toMatchObject({ color: OTHER_COLOR, other: true });
    expect(new Set(split!.series.map((s) => s.color)).size).toBe(6);
    for (const row of split!.rows) expect(row.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(row.total);
  });

  it('keeps a colour on its value when the order by size changes', () => {
    const few = { ...result, split: { ...result.split, columns: columns.slice(0, 3) } };
    const flipped = { ...few, split: { ...few.split, columns: [...few.split.columns].reverse() } };
    expect(resolveVisual(undefined, flipped).split!.series).toEqual(resolveVisual(undefined, few).split!.series);
  });

  it('shows every column in a pivot table, with nothing folded', () => {
    const { split } = resolveVisual({ chart: 'pivot' }, result);
    expect(split!.series).toHaveLength(7);
    expect(split!.series.some((s) => s.other)).toBe(false);
    expect(split!.total).toBe(35);
  });

  it('shades a heatmap for any measure, with every column and nothing folded', () => {
    const averages = { ...result, additive: undefined, split: { ...result.split, additive: undefined } };
    const { chart, split, showValues } = resolveVisual({ chart: 'heatmap' }, averages);
    expect(chart).toBe('heatmap');
    expect(showValues).toBe(true);
    expect(split!.series).toHaveLength(7);
    expect(split!.series.some((s) => s.other)).toBe(false);
    expect(chartsFor(result)).toContain('heatmap');
    expect(chartUnavailable('heatmap', { rows: 'group', columns: 'none', additive: true })).toMatch(/second breakdown/);
    expect(chartUnavailable('heatmap', { rows: 'group', columns: 'time', additive: false })).toBeUndefined();
  });

  it('never stacks or folds averages', () => {
    const averages = { ...result, additive: undefined, split: { ...result.split, additive: undefined } };
    const { chart, split } = resolveVisual({ chart: 'stacked' }, averages);
    expect(chart).toBe('grouped');
    expect(split!.series.some((s) => s.other)).toBe(false);
  });

  it('leaves the second breakdown out of charts that show one', () => {
    expect(resolveVisual({ chart: 'bar' }, result).split).toBeUndefined();
  });

  it('says why a chart does not fit, and recommends one that does', () => {
    const base = { rows: 'group', columns: 'none', additive: true } as const;
    expect(chartUnavailable('stacked', base)).toMatch(/second breakdown/);
    expect(chartUnavailable('stacked_area', { ...base, columns: 'group' })).toMatch(/period/);
    expect(chartUnavailable('stacked100', { ...base, columns: 'group', additive: false })).toMatch(/cannot be stacked/);
    for (const rows of ['none', 'group', 'time'] as const)
      for (const columns of ['none', 'group', 'time'] as const)
        for (const additive of [true, false]) {
          const shape = { rows, columns, additive };
          expect(chartUnavailable(recommendedChart(shape), shape)).toBeUndefined();
        }
  });
});
