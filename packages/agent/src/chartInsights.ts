// Insights drawn on a chart (D3.3): the periods worth a second look, and an
// optional forecast. Worked out from the card's own values, so every note can
// be checked against the chart, and no AI is asked. No database access, so
// client components may import it as '@koora/agent/chart-insights'.

import type { MetricResult } from '@koora/analytics';
import { compactVisual, formatVisualValue, type ChartType, type ResolvedVisual } from './visual';

type Result = Pick<MetricResult, 'breakdown' | 'breakdownKind' | 'periods' | 'sameScale' | 'valueFormat'>;

export const MARK_KINDS = ['unusual', 'shift', 'high', 'low'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];
/** A period worth a second look, with the reason in one line. */
export interface ChartMark {
  label: string;
  value: number;
  kind: MarkKind;
  note: string;
}

/** Fewer complete periods than this say too little about what is usual. */
export const MIN_PERIODS = 8;
const MAX_UNUSUAL = 3;
/** Each side of a trend break needs this many periods to have a trend of its own. */
const MIN_SIDE = 5;
/** A change smaller than this share of the usual level is not worth a mark, however steady the rest is. */
const MIN_CHANGE = 0.15;

const DAY_MS = 86_400_000;
type Grain = NonNullable<MetricResult['periods']>['grain'];

interface Point {
  label: string;
  value: number;
  /** The period's place in time, so a missing period leaves a gap rather than shifting the rest. */
  t: number;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
/** The usual distance from zero, on the scale of a standard deviation, unmoved by a few extremes. */
const spread = (residuals: number[]) => 1.4826 * median(residuals.map(Math.abs));

/** A period label as a number that goes up by one each period. */
function periodNumber(label: string, grain: Grain): number | null {
  const m = label.match(/^(\d{4})(?:-(?:Q([1-4])|(\d{2})(?:-(\d{2}))?))?$/);
  if (!m) return null;
  const year = Number(m[1]);
  if (grain === 'year') return year;
  if (grain === 'quarter') return m[2] ? year * 4 + Number(m[2]) - 1 : null;
  if (!m[3]) return null;
  if (grain === 'month') return year * 12 + Number(m[3]) - 1;
  if (!m[4]) return null;
  const day = Date.UTC(year, Number(m[3]) - 1, Number(m[4])) / DAY_MS;
  // Day 4 was a Monday, and weeks are named by their Monday.
  return grain === 'week' ? Math.floor((day - 4) / 7) : day;
}

function periodName(t: number, grain: Grain): string {
  if (grain === 'year') return String(t);
  if (grain === 'quarter') return `${Math.floor(t / 4)}-Q${(t % 4) + 1}`;
  if (grain === 'month') return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  return new Date((grain === 'week' ? t * 7 + 4 : t) * DAY_MS).toISOString().slice(0, 10);
}

/** The complete periods, oldest first. */
function completePoints(result: Result): Point[] {
  if (result.breakdownKind !== 'time' || !result.periods) return [];
  const { grain, incomplete } = result.periods;
  const skip = new Set(incomplete);
  return (result.breakdown ?? [])
    .flatMap((b) => {
      const t = skip.has(b.label) ? null : periodNumber(b.label, grain);
      return t === null ? [] : [{ label: b.label, value: b.value, t }];
    })
    .sort((a, b) => a.t - b.t);
}

interface Trend {
  slope: number;
  at: (t: number) => number;
}
/** A straight line through the points that one or two extremes cannot pull (Theil–Sen). */
function trendOf(points: Point[]): Trend {
  const slopes = points.flatMap((a, i) => points.slice(i + 1).map((b) => (b.value - a.value) / (b.t - a.t)));
  const slope = slopes.length ? median(slopes) : 0;
  const base = median(points.map((p) => p.value - slope * p.t));
  return { slope, at: (t) => base + slope * t };
}
const residualsOf = (points: Point[], trend = trendOf(points)) => points.map((p) => p.value - trend.at(p.t));
const sumAbs = (values: number[]) => values.reduce((sum, v) => sum + Math.abs(v), 0);

/**
 * How far values stray by chance at this level. Counts vary by about their
 * square root even when nothing changes: 2 hires and then 5 is not news.
 */
const chance = (level: number, counted: boolean) => (counted ? Math.sqrt(Math.max(1, Math.abs(level))) : 0);

interface Shift {
  /** Index of the first period after the change. */
  at: number;
  kind: 'level' | 'direction';
  before: Trend;
  after: Trend;
  noise: number;
}

/** The one place where a line each side fits far better than one line throughout, if there is one. */
function findShift(points: Point[], counted: boolean): Shift | null {
  let best: { at: number; error: number } | null = null;
  for (let at = MIN_SIDE; at <= points.length - MIN_SIDE; at++) {
    const error = sumAbs(residualsOf(points.slice(0, at))) + sumAbs(residualsOf(points.slice(at)));
    if (!best || error < best.error) best = { at, error };
  }
  if (!best || best.error > 0.5 * sumAbs(residualsOf(points))) return null;

  const [left, right] = [points.slice(0, best.at), points.slice(best.at)];
  const [before, after] = [trendOf(left), trendOf(right)];
  const level = median(left.map((p) => p.value));
  const noise = Math.max(spread([...residualsOf(left, before), ...residualsOf(right, after)]), chance(level, counted));
  const enough = Math.max(4 * noise, MIN_CHANGE * Math.abs(level));

  const start = right[0]!.t;
  if (Math.abs(after.at(start) - before.at(start)) > enough) return { at: best.at, kind: 'level', before, after, noise };
  // No jump, so the direction must have changed: compare the end with where the first trend was heading.
  const end = right.at(-1)!.t;
  if (Math.abs(after.at(end) - before.at(end)) > enough) return { at: best.at, kind: 'direction', before, after, noise };
  return null;
}

/** Periods far from what the ones around them suggest, strongest first. */
function findUnusual(points: Point[], counted: boolean): Array<{ point: Point; expected: number; score: number }> {
  if (points.length < MIN_SIDE) return [];
  const expected = points.map((p, i) => {
    const near = points
      .filter((_, j) => j !== i)
      .sort((a, b) => Math.abs(a.t - p.t) - Math.abs(b.t - p.t))
      .slice(0, 6);
    return trendOf(near).at(p.t);
  });
  const usual = spread(points.map((p, i) => p.value - expected[i]!));
  return points
    .map((point, i) => {
      const off = Math.abs(point.value - expected[i]!);
      const noise = Math.max(usual, chance(expected[i]!, counted));
      const matters = off > 0 && off >= MIN_CHANGE * Math.abs(expected[i]!);
      return { point, expected: expected[i]!, score: matters ? (noise ? off / noise : Infinity) : 0 };
    })
    .filter((c) => c.score > 4)
    .sort((a, b) => b.score - a.score);
}

const PER_YEAR: Partial<Record<Grain, number>> = { month: 12, quarter: 4 };
const PLURAL: Record<Grain, string> = { day: 'days', week: 'weeks', month: 'months', quarter: 'quarters', year: 'years' };

/** The marks for a breakdown by period, oldest first, at most one for each period. */
export function chartMarks(result: Result): ChartMark[] {
  const all = completePoints(result);
  if (all.length < MIN_PERIODS) return [];
  const { grain } = result.periods!;
  const counted = !result.sameScale;
  const fmt = (v: number) => formatVisualValue(Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10, result.valueFormat, true);
  const marks = new Map<string, ChartMark>();
  const mark = (p: Point, kind: MarkKind, note: string) => {
    if (!marks.has(p.label)) marks.set(p.label, { label: p.label, value: p.value, kind, note });
  };

  // Records often start part way through the first period, so a count there may be short.
  const points = counted ? all.slice(1) : all;
  const shift = findShift(points, counted);
  const sides = shift ? [points.slice(0, shift.at), points.slice(shift.at)] : [points];

  const unusual = sides.flatMap((side) => findUnusual(side, counted));
  const yearly = PER_YEAR[grain];
  const same = (a: (typeof unusual)[number], b: (typeof unusual)[number]) =>
    yearly !== undefined && Math.abs(a.point.t - b.point.t) === yearly && a.point.value > a.expected === b.point.value > b.expected;
  unusual
    // A December peak every year is the season, not a surprise.
    .filter((u) => !unusual.some((other) => same(u, other)))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_UNUSUAL)
    .forEach(({ point, expected }) => {
      const nonNegative = all.every((p) => p.value >= 0);
      mark(
        point,
        'unusual',
        `Unusually ${point.value > expected ? 'high' : 'low'}: about ${fmt(nonNegative ? Math.max(0, expected) : expected)} would fit the ${PLURAL[grain]} around it.`,
      );
    });

  if (shift) {
    const [left, right] = [sides[0]!, sides[1]!];
    const first = right[0]!;
    if (shift.kind === 'level') {
      const level = (side: Point[]) => fmt(median(side.map((p) => p.value)));
      mark(first, 'shift', `A new level starts here: typically ${level(left)} before, ${level(right)} since.`);
    } else {
      const way = (trend: Trend, side: Point[]) => {
        const change = trend.slope * (side.at(-1)!.t - side[0]!.t);
        return Math.abs(change) <= Math.max(2 * shift.noise, 0.05 * Math.abs(median(side.map((p) => p.value)))) ? 'steady' : change > 0 ? 'rising' : 'falling';
      };
      const [was, is] = [way(shift.before, left), way(shift.after, right)];
      const faster = Math.abs(shift.after.slope) > Math.abs(shift.before.slope);
      mark(first, 'shift', `The trend changes here: ${was} before, ${is === was ? `${is} ${faster ? 'faster' : 'more slowly'}` : is} since.`);
    }
  }

  const last = all.at(-1)!;
  const earlier = all.slice(0, -1).map((p) => p.value);
  if (earlier.every((v) => v < last.value)) mark(last, 'high', `The highest of all ${all.length} complete ${PLURAL[grain]}.`);
  else if (earlier.every((v) => v > last.value)) mark(last, 'low', `The lowest of all ${all.length} complete ${PLURAL[grain]}.`);

  return all.flatMap((p) => marks.get(p.label) ?? []);
}

export interface ForecastPoint {
  label: string;
  value: number;
  low: number;
  high: number;
}
export type Forecast = { ok: true; points: ForecastPoint[]; /** The last complete period, where the forecast starts. */ from: string; note: string } | { ok: false; reason: string };

/** A trend is assumed to fade by this much each period: recent growth rarely carries on for ever. */
const DAMPING = 0.9;
/** Most recent periods a forecast learns from. */
const MAX_HISTORY = 60;

interface Fit {
  level: number;
  trend: number;
  /** Squared error of each one-step forecast, after the first few used to get going. */
  error: number;
}
/** Damped exponential smoothing: the level and trend after the last value. */
function smooth(values: number[], alpha: number, beta: number): Fit {
  const warm = Math.min(4, values.length - 1);
  let level = values[0]!;
  let trend = (values[warm]! - values[0]!) / warm;
  let error = 0;
  for (const v of values.slice(1)) {
    const expected = level + DAMPING * trend;
    const miss = v - expected;
    error += miss * miss;
    level = expected + alpha * miss;
    trend = DAMPING * trend + alpha * beta * miss;
  }
  return { level, trend, error };
}

/** The next periods if the recent trend carries on and slows, with the range the real value should usually fall in. */
export function forecastOf(result: Result, periods: number): Forecast {
  if (result.breakdownKind !== 'time' || !result.periods) return { ok: false, reason: 'A forecast needs a breakdown by period.' };
  const { grain } = result.periods;
  const complete = completePoints(result);
  const points = (result.sameScale ? complete : complete.slice(1)).slice(-MAX_HISTORY);
  if (points.length < MIN_PERIODS) {
    return { ok: false, reason: `No forecast yet: it needs at least ${MIN_PERIODS + (result.sameScale ? 0 : 1)} complete ${PLURAL[grain]}.` };
  }
  if (points.at(-1)!.t - points[0]!.t !== points.length - 1) {
    return { ok: false, reason: `No forecast: some ${PLURAL[grain]} in between have no records.` };
  }

  const values = points.map((p) => p.value);
  let best: (Fit & { alpha: number; beta: number }) | null = null;
  for (let alpha = 0.1; alpha < 1; alpha += 0.1) {
    for (const beta of [0, 0.1, 0.2, 0.4]) {
      const fit = smooth(values, alpha, beta);
      if (!best || fit.error < best.error) best = { ...fit, alpha, beta };
    }
  }
  const { alpha, beta, level, trend, error } = best!;
  const variance = error / Math.max(1, values.length - 4);

  const whole = values.every(Number.isInteger);
  const floor = values.every((v) => v >= 0) ? 0 : -Infinity;
  const ceiling = result.valueFormat === 'percent' && values.every((v) => v <= 100) ? 100 : Infinity;
  const tidy = (v: number) => {
    const held = Math.min(ceiling, Math.max(floor, v));
    return whole ? Math.round(held) : Math.round(held * 100) / 100;
  };

  const last = points.at(-1)!;
  // A forecast further out than half of what it learned from is a guess.
  const ahead = Math.min(periods, Math.floor(points.length / 2));
  let faded = 0;
  let growth = 1;
  const drawn = Array.from({ length: ahead }, (_, i): ForecastPoint => {
    faded += DAMPING ** (i + 1);
    if (i > 0) growth += (alpha * (1 + beta * (faded - DAMPING ** (i + 1)))) ** 2;
    const middle = level + faded * trend;
    // Eight times in ten, the real value should be inside.
    const reach = 1.4 * Math.sqrt(variance * growth);
    return { label: periodName(last.t + i + 1, grain), value: tidy(middle), low: tidy(middle - reach), high: tidy(middle + reach) };
  });
  const shorter = ahead < periods ? ` Only ${ahead} ahead, as there are ${points.length} complete ${PLURAL[grain]} to learn from.` : '';
  return {
    ok: true,
    points: drawn,
    from: last.label,
    note: `Dashed: forecast if the recent trend carries on, seasons aside. The real value should fall in the band about 8 times in 10.${shorter}`,
  };
}

/** Charts with one mark for each period to point at. Lines for several groups have no mark for the total. */
const MARKED_CHARTS: readonly ChartType[] = ['column', 'line', 'area', 'bar', 'stacked', 'stacked_area'];
const FORECAST_CHARTS: readonly ChartType[] = ['column', 'line', 'area'];
/** Whether a chart by period can carry marks or a forecast. */
export const canMark = (chart: ChartType, hasSplit: boolean) => MARKED_CHARTS.includes(chart) && !(hasSplit && chart === 'line');
export const canForecast = (chart: ChartType, hasSplit: boolean) => FORECAST_CHARTS.includes(chart) && !(hasSplit && chart === 'line');

export interface ChartInsights {
  marks: ChartMark[];
  /** Set when the card asks for one and its chart can show it. */
  forecast?: Forecast;
}

/** What a card's settings ask to be drawn over its chart. Marks are on unless turned off; a forecast is off unless asked for. */
export function insightsFor(rawSpec: unknown, visual: Pick<ResolvedVisual, 'chart' | 'points' | 'split'>, result: Result): ChartInsights {
  const spec = compactVisual(rawSpec);
  const hasSplit = Boolean(visual.split);
  const drawn = new Set(visual.points.map((p) => p.label));
  return {
    marks: spec?.insights !== false && canMark(visual.chart, hasSplit) ? chartMarks(result).filter((m) => drawn.has(m.label)) : [],
    ...(spec?.forecast && result.breakdownKind === 'time' && canForecast(visual.chart, hasSplit) ? { forecast: forecastOf(result, spec.forecast) } : {}),
  };
}
