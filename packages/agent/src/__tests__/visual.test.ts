import { describe, expect, it } from 'vitest';
import { CUSTOM_CARD_PRESETS } from '@koora/analytics';
import { chartsFor, compactVisual, formatVisualValue, PRESETS_WITH_BREAKDOWN, resolveVisual, visualSpecSchema } from '../visual';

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
    expect(chartsFor({ breakdown: groups, additive: true })).toEqual(['bar', 'column', 'donut', 'share', 'number']);
    expect(chartsFor({ breakdown: groups })).toEqual(['bar', 'column', 'number']);
    expect(chartsFor({ breakdown: [{ label: 'A', value: -1 }, { label: 'B', value: 2 }], additive: true })).not.toContain('donut');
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
