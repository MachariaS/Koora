// How single values are spread (F11 step 3): a histogram, a box plot by group
// and a scatter of two numbers. These come from one value per person, so they
// are worked out here and only the result leaves the server: never a name,
// never a group under MIN_GROUP_SIZE, and no outlier on its own. Pure.

import { MIN_GROUP_SIZE } from './flow';
import type { MetricConfig, MetricField } from './metrics';

export const SPREAD_KINDS = ['histogram', 'box', 'scatter'] as const;
export type SpreadKind = (typeof SPREAD_KINDS)[number];

type FieldLike = Pick<MetricField, 'label' | 'format' | 'restricted' | 'personal'> & { calc?: { reads: string[] } };

/**
 * Pay, whether or not anybody marked the field restricted: a chart of single
 * values shows more than an average does. A field worked out from pay is pay.
 */
export function isPayField(field: FieldLike, fields: Record<string, FieldLike>): boolean {
  return (
    Boolean(field.restricted) ||
    field.personal === 'pay' ||
    field.format === 'currency' ||
    /\b(pay|payroll|salar(y|ies)|wages?|compensation|remuneration|bonus(es)?|earnings|ctc)\b/i.test(field.label) ||
    (field.calc?.reads ?? []).some((key) => fields[key] !== undefined && fields[key] !== field && isPayField(fields[key]!, fields))
  );
}

/** Averages, sums, minimums and maximums read a number from each record, so those numbers have a spread. */
export const measuresValues = (aggregation: MetricConfig['aggregation']): boolean => ['sum', 'average', 'min', 'max'].includes(aggregation);

/** The charts of single values a metric can be drawn as. Empty for pay unless the reader may see restricted fields. */
export function spreadsFor(
  config: Pick<MetricConfig, 'field' | 'aggregation' | 'compareWith'>,
  fields: Record<string, FieldLike>,
  access: { restricted: boolean },
): SpreadKind[] {
  if (!measuresValues(config.aggregation)) return [];
  const seen = (key: string) => fields[key] !== undefined && (access.restricted || !isPayField(fields[key]!, fields));
  if (!seen(config.field)) return [];
  // A scatter has a dot for each person, and the number beside a rating can say whose it is.
  const dots = config.compareWith && seen(config.compareWith) && (access.restricted || ![config.field, config.compareWith].some((key) => fields[key]!.personal));
  return ['histogram', 'box', ...(dots ? (['scatter'] as const) : [])];
}

export interface SpreadBin {
  from: number;
  /** Not included in the bin, except where the bin holds one whole number (from === to). */
  to: number;
  /** Null when 1 to 4 records fall here: said to be few, never counted. */
  count: number | null;
  /** Small groups at this end were added in, so it means "and below" or "and above". */
  open?: 'below' | 'above';
}

export interface SpreadBox {
  label: string;
  n: number;
  /** The middle 80% runs from p10 to p90. The very lowest and highest are one person's, so they are not sent. */
  p10: number;
  q1: number;
  median: number;
  q3: number;
  p90: number;
}

export interface Spread {
  kind: SpreadKind;
  /** Records with a value (for a scatter, with both). */
  count: number;
  /** Too few records to show anything. */
  tooFew?: true;
  bins?: SpreadBin[];
  boxes?: SpreadBox[];
  /** Groups left out for being too small. */
  hiddenGroups?: number;
  /** Rounded to a fiftieth of each range; `n` records share a dot. */
  points?: Array<{ x: number; y: number; n: number }>;
  /** Pearson's r, from 10 records up. */
  correlation?: number;
  /** For a scatter: the second number, along the bottom. */
  x?: { label: string; format?: 'number' | 'currency' | 'percent' };
}

/** 1, 2, 2.5 or 5 times a power of ten, at or above `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw * (1 - 1e-9))!;
}

const tidy = (n: number) => Number(n.toPrecision(12));

export function histogram(values: readonly number[]): SpreadBin[] {
  if (values.length < MIN_GROUP_SIZE) return [];
  const low = values.reduce((a, b) => Math.min(a, b));
  const high = values.reduce((a, b) => Math.max(a, b));
  // Ratings and other short scales get a column for each whole number.
  const whole = high - low <= 11 && values.every(Number.isInteger);
  const step = whole ? 1 : niceStep((high - low) / Math.min(12, Math.max(5, Math.ceil(Math.log2(values.length)) + 1)));
  const first = Math.floor(low / step + 1e-9);
  const last = Math.floor(high / step + 1e-9);
  const counts = Array.from({ length: last - first + 1 }, () => 0);
  for (const v of values) counts[Math.min(counts.length - 1, Math.max(0, Math.floor(v / step + 1e-9) - first))]!++;

  // An outlier is one person: each end is added inwards until it is a group.
  let start = 0;
  let end = counts.length - 1;
  let below = counts[0]!;
  while (below < MIN_GROUP_SIZE && start < end) below += counts[++start]!;
  let above = counts[end]!;
  while (above < MIN_GROUP_SIZE && end > start) above += counts[--end]!;
  if (start === end) {
    return [{ from: tidy(first * step), to: tidy((last + (whole ? 0 : 1)) * step), count: values.length }];
  }

  const middle = counts.slice(start + 1, end);
  const few = middle.map((c) => c > 0 && c < MIN_GROUP_SIZE);
  // One hidden count could be worked out from the others, so a second is hidden with it.
  if (few.filter(Boolean).length === 1) {
    const next = middle.reduce((best, c, i) => (!few[i] && c > 0 && (best < 0 || c < middle[best]!) ? i : best), -1);
    if (next >= 0) few[next] = true;
  }
  const edge = (i: number) => tidy((first + i) * step);
  const upper = (i: number) => (whole ? edge(i) : edge(i + 1));
  return [
    { from: edge(start), to: upper(start), count: below, ...(start > 0 ? { open: 'below' as const } : {}) },
    ...middle.map((c, i) => ({ from: edge(start + 1 + i), to: upper(start + 1 + i), count: few[i] ? null : c })),
    { from: edge(end), to: upper(end), count: above, ...(end < counts.length - 1 ? { open: 'above' as const } : {}) },
  ];
}

/** Linear interpolation between the closest ranks. `sorted` runs smallest first. */
export function quantile(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.min(low + 1, sorted.length - 1)]! - sorted[low]!) * (at - low);
}

/** One box per group, highest middle value first. */
export function boxes(groups: ReadonlyMap<string, readonly number[]>): { boxes: SpreadBox[]; hiddenGroups: number } {
  const out: SpreadBox[] = [];
  let hiddenGroups = 0;
  for (const [label, values] of groups) {
    if (!values.length) continue;
    if (values.length < MIN_GROUP_SIZE) {
      hiddenGroups++;
      continue;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const at = (q: number) => Math.round(quantile(sorted, q) * 100) / 100;
    out.push({ label, n: sorted.length, p10: at(0.1), q1: at(0.25), median: at(0.5), q3: at(0.75), p90: at(0.9) });
  }
  return { boxes: out.sort((a, b) => b.median - a.median), hiddenGroups };
}

export function scatter(pairs: ReadonlyArray<readonly [x: number, y: number]>): Pick<Spread, 'points' | 'correlation'> {
  if (pairs.length < MIN_GROUP_SIZE) return {};
  const stepOf = (values: number[]) => niceStep((values.reduce((a, b) => Math.max(a, b)) - values.reduce((a, b) => Math.min(a, b))) / 50);
  const xs = pairs.map((p) => p[0]);
  const ys = pairs.map((p) => p[1]);
  const stepX = stepOf(xs);
  const stepY = stepOf(ys);
  const dots = new Map<string, { x: number; y: number; n: number }>();
  for (const [px, py] of pairs) {
    const x = tidy(Math.round(px / stepX) * stepX);
    const y = tidy(Math.round(py / stepY) * stepY);
    const dot = dots.get(`${x}|${y}`);
    if (dot) dot.n++;
    else dots.set(`${x}|${y}`, { x, y, n: 1 });
  }
  // Sorted, so their order says nothing about the records'.
  const points = [...dots.values()].sort((a, b) => a.x - b.x || a.y - b.y);

  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const mx = mean(xs);
  const my = mean(ys);
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (const [x, y] of pairs) {
    xy += (x - mx) * (y - my);
    xx += (x - mx) ** 2;
    yy += (y - my) ** 2;
  }
  const r = xx > 0 && yy > 0 ? Math.round((xy / Math.sqrt(xx * yy)) * 100) / 100 : undefined;
  return { points, ...(pairs.length >= 10 && r !== undefined ? { correlation: r } : {}) };
}
