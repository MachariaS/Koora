import { describe, expect, it } from 'vitest';
import { canForecast, canMark, chartMarks, forecastOf, insightsFor } from '../chartInsights';
import { compactVisual, resolveVisual, visualSpecSchema } from '../visual';

/** Monthly values from January 2024. */
const monthly = (values: number[], opts: { incomplete?: string[]; sameScale?: true; valueFormat?: 'percent' } = {}) => {
  const breakdown = values.map((value, i) => ({ label: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, value }));
  const { incomplete = [], ...rest } = opts;
  return { breakdown, breakdownKind: 'time' as const, periods: { grain: 'month' as const, incomplete }, ...rest };
};
const kinds = (r: Parameters<typeof chartMarks>[0]) => chartMarks(r).map((m) => [m.label, m.kind]);
const steady = [40, 42, 39, 41, 43, 40, 38, 41, 42, 40, 39, 41];

describe('chart marks', () => {
  it('says nothing about steady values, small counts or a short history', () => {
    expect(chartMarks(monthly(steady))).toEqual([]);
    // Two hires one month and five the next is chance, not news.
    expect(chartMarks(monthly([2, 3, 1, 5, 2, 0, 4, 2, 3, 1, 5, 2]))).toEqual([]);
    expect(chartMarks(monthly([10, 10, 90, 10, 10]))).toEqual([]);
    expect(chartMarks(monthly(Array(12).fill(7)))).toEqual([]);
  });

  it('marks an unusual period and says what would fit', () => {
    const values = [...steady];
    values[6] = 95;
    const [mark, ...rest] = chartMarks(monthly(values));
    expect(rest).toEqual([]);
    expect(mark).toMatchObject({ label: '2024-07', value: 95, kind: 'unusual' });
    expect(mark!.note).toMatch(/^Unusually high: about 4\d(\.\d)? would fit the months around it\.$/);
    values[6] = 3;
    expect(chartMarks(monthly(values))[0]!.note).toMatch(/^Unusually low/);
  });

  it('never judges a period that is not complete, or a first one records may have joined late', () => {
    const r = monthly([...steady, 4], { incomplete: ['2025-01'] });
    expect(chartMarks(r)).toEqual([]);
    expect(kinds(monthly([...steady, 4]))).toEqual([['2025-01', 'unusual']]);
    expect(chartMarks(monthly([3, ...steady]))).toEqual([]);
  });

  it('does not call a peak that comes every year unusual', () => {
    const years = [...steady, ...steady].map((v, i) => (i % 12 === 11 ? 100 : v));
    expect(kinds(monthly(years)).filter(([, kind]) => kind === 'unusual')).toEqual([]);
  });

  it('marks where the level or the direction changes', () => {
    const level = chartMarks(monthly([...steady, ...steady.map((v) => v + 40)]));
    expect(level.find((m) => m.kind === 'shift')).toMatchObject({ label: '2025-01', note: expect.stringMatching(/^A new level starts here: typically 4\S* before, 8\S* since\.$/) });
    expect(level.some((m) => m.kind === 'unusual')).toBe(false);

    const up = Array.from({ length: 12 }, (_, i) => 100 + i * 12);
    const turn = chartMarks(monthly([...up, ...up.map((v) => 340 - v)]));
    expect(turn.find((m) => m.kind === 'shift')!.note).toBe('The trend changes here: rising before, falling since.');
  });

  it('marks the latest period when it beats every one before it', () => {
    expect(kinds(monthly([...steady, 46]))).toEqual([['2025-01', 'high']]);
    expect(chartMarks(monthly([...steady, 46]))[0]!.note).toBe('The highest of all 13 complete months.');
    expect(kinds(monthly([...steady, 43]))).toEqual([]);
    expect(kinds(monthly([...steady, 36]))).toEqual([['2025-01', 'low']]);
  });

  it('needs periods, not groups', () => {
    expect(chartMarks({ breakdown: steady.map((value, i) => ({ label: `Team ${i}`, value })) })).toEqual([]);
  });
});

describe('forecasts', () => {
  const growth = Array.from({ length: 18 }, (_, i) => 200 + i * 3 + (i % 3));

  it('carries a trend on, slowing, with a range that widens', () => {
    const f = forecastOf(monthly(growth, { sameScale: true }), 3);
    if (!f.ok) throw new Error(f.reason);
    expect(f.from).toBe('2025-06');
    expect(f.points.map((p) => p.label)).toEqual(['2025-07', '2025-08', '2025-09']);
    const last = growth.at(-1)!;
    expect(f.points[0]!.value).toBeGreaterThan(last - 2);
    expect(f.points[2]!.value).toBeGreaterThan(f.points[0]!.value);
    expect(f.points[2]!.value).toBeLessThanOrEqual(last + 10);
    const width = f.points.map((p) => p.high - p.low);
    expect(width[2]!).toBeGreaterThanOrEqual(width[0]!);
    for (const p of f.points) expect(p.low <= p.value && p.value <= p.high).toBe(true);
  });

  it('starts from the last complete period, so a part month is forecast whole', () => {
    const f = forecastOf(monthly([...steady, 6], { incomplete: ['2025-01'] }), 2);
    expect(f).toMatchObject({ ok: true, from: '2024-12', points: [{ label: '2025-01' }, { label: '2025-02' }] });
    if (f.ok) expect(f.points[0]!.value).toBeGreaterThan(30);
  });

  it('stays within what is possible', () => {
    const falling = forecastOf(monthly([50, 45, 40, 34, 29, 24, 18, 13, 8, 3]), 4);
    if (!falling.ok) throw new Error(falling.reason);
    expect(Math.min(...falling.points.map((p) => p.low))).toBe(0);
    const rate = forecastOf(monthly([70, 74, 78, 83, 86, 90, 94, 97, 99], { sameScale: true, valueFormat: 'percent' }), 4);
    if (!rate.ok) throw new Error(rate.reason);
    expect(Math.max(...rate.points.map((p) => p.high))).toBe(100);
  });

  it('looks no further than half of its history, and says so', () => {
    const f = forecastOf(monthly(growth.slice(0, 8), { sameScale: true }), 12);
    expect(f).toMatchObject({ ok: true, note: expect.stringContaining('Only 4 ahead') });
    if (f.ok) expect(f.points).toHaveLength(4);
  });

  it('says why there is none', () => {
    expect(forecastOf(monthly(growth.slice(0, 6)), 3)).toMatchObject({ ok: false, reason: 'No forecast yet: it needs at least 9 complete months.' });
    const gap = monthly(growth, { sameScale: true });
    gap.breakdown.splice(5, 1);
    expect(forecastOf(gap, 3)).toMatchObject({ ok: false, reason: expect.stringContaining('have no records') });
    expect(forecastOf({ breakdown: [] }, 3).ok).toBe(false);
  });

  it('names weeks, quarters, days and years as the engine does', () => {
    const next = (grain: 'day' | 'week' | 'quarter' | 'year', labels: string[]) => {
      const f = forecastOf({ breakdown: labels.map((label, i) => ({ label, value: 10 + i })), breakdownKind: 'time', sameScale: true, periods: { grain, incomplete: [] } }, 2);
      return f.ok ? f.points.map((p) => p.label) : f.reason;
    };
    const days = (step: number, from: string) => Array.from({ length: 8 }, (_, i) => new Date(Date.parse(from) + i * step * 86_400_000).toISOString().slice(0, 10));
    expect(next('day', days(1, '2026-02-20'))).toEqual(['2026-02-28', '2026-03-01']);
    expect(next('week', days(7, '2026-11-02'))).toEqual(['2026-12-28', '2027-01-04']);
    expect(next('quarter', Array.from({ length: 8 }, (_, i) => `${2025 + Math.floor(i / 4)}-Q${(i % 4) + 1}`))).toEqual(['2027-Q1', '2027-Q2']);
    expect(next('year', Array.from({ length: 8 }, (_, i) => String(2018 + i)))).toEqual(['2026', '2027']);
  });
});

describe('a card’s settings', () => {
  const result = monthly([...steady, 46]);
  const drawn = (spec: object) => insightsFor(spec, resolveVisual(spec, result), result);

  it('marks by default, forecasts only when asked', () => {
    expect(drawn({}).marks).toHaveLength(1);
    expect(drawn({}).forecast).toBeUndefined();
    expect(drawn({ insights: false }).marks).toEqual([]);
    expect(drawn({ chart: 'line', forecast: 3 }).forecast).toMatchObject({ ok: true });
    expect(drawn({ chart: 'number', forecast: 3 })).toEqual({ marks: [] });
  });

  it('only marks periods the chart draws', () => {
    const spiked = monthly(steady.map((v, i) => (i === 5 ? 95 : v)));
    expect(insightsFor({}, resolveVisual({ limit: 3 }, spiked), spiked).marks).toEqual([]);
  });

  it('knows which charts can show them', () => {
    expect([canMark('stacked', true), canMark('line', true), canMark('grouped', true), canMark('stacked100', true)]).toEqual([true, false, false, false]);
    expect([canForecast('line', false), canForecast('line', true), canForecast('stacked', true)]).toEqual([true, false, false]);
  });

  it('saves only what differs from the defaults', () => {
    expect(compactVisual({ insights: true })).toBeUndefined();
    expect(compactVisual({ insights: false, forecast: 3 })).toEqual({ insights: false, forecast: 3 });
    expect(visualSpecSchema.safeParse({ forecast: 13 }).success).toBe(false);
  });
});
