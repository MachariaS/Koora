// The visual spec (D2): how a card draws its result, kept apart from what it
// measures. The card builder, Ask Koora, the dashboard and shared or printed
// copies all read this one definition. No database access, so client
// components may import it as '@koora/agent/visual'.

import type { MetricResult } from '@koora/analytics';
import { z } from 'zod';

export const CHART_TYPES = ['auto', 'number', 'bar', 'column', 'line', 'area', 'donut', 'share'] as const;
export const VISUAL_SORTS = ['largest', 'smallest', 'name'] as const;
export const VISUAL_COLORS = ['teal', 'blue', 'amber'] as const;

export const MAX_VISUAL_LIMIT = 50;
const DEFAULT_CATEGORIES = 6;
const DEFAULT_PERIODS = 24;
/** A donut or share bar names this many groups; the rest become one "Other" part. */
const NAMED_PARTS = 5;

export const visualSpecSchema = z.object({
  chart: z
    .enum(CHART_TYPES)
    .optional()
    .describe('auto: columns for a breakdown by period, bars otherwise. number: no chart. line, area: only for a breakdown by period. donut, share (one bar split into parts of 100%): only for counts or sums by group, never averages or rates'),
  sort: z.enum(VISUAL_SORTS).optional().describe('Order of the groups; periods always run oldest to newest'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_VISUAL_LIMIT)
    .optional()
    .describe('Most groups to draw (6 by default), or most recent periods (24 by default)'),
  color: z.enum(VISUAL_COLORS).optional(),
  showTotal: z.boolean().optional().describe('false hides the big number above the chart'),
  showValues: z.boolean().optional().describe('Write the value beside each mark; on by default for bars only'),
});
export type VisualSpec = z.infer<typeof visualSpecSchema>;
export type ChartType = (typeof CHART_TYPES)[number];

/** Strongest first. Bars step down the ramp by rank; columns and lines use the first. */
export const VISUAL_RAMPS: Record<(typeof VISUAL_COLORS)[number], readonly string[]> = {
  teal: ['#14B8A6', '#0D9488', '#0F766E', '#115E59', '#134E4A'],
  blue: ['#3B82F6', '#2563EB', '#1D4ED8', '#1E40AF', '#1E3A8A'],
  amber: ['#F59E0B', '#D97706', '#B45309', '#92400E', '#78350F'],
};

/**
 * Colours for the parts of a donut or share bar, in fixed order: neighbours
 * stay apart for colour-blind readers on the card background. "Other" is grey.
 */
export const PART_COLORS = ['#0D9488', '#3B82F6', '#D97706', '#8B5CF6', '#DB2777'] as const;
export const OTHER_COLOR = '#737373';

type Breakdown = Pick<MetricResult, 'breakdown' | 'breakdownKind' | 'additive'>;

/**
 * The charts this result can be drawn as, in menu order. Parts of a whole need
 * values that add up to one: counts and sums do, averages and rates do not.
 */
export function chartsFor(result: Breakdown): Array<Exclude<ChartType, 'auto'>> {
  const all = result.breakdown ?? [];
  if (!all.length) return ['number'];
  if (result.breakdownKind === 'time') return ['column', 'line', 'area', 'bar', 'number'];
  const whole = result.additive === true && all.every((b) => b.value >= 0) && all.some((b) => b.value > 0);
  return whole ? ['bar', 'column', 'donut', 'share', 'number'] : ['bar', 'column', 'number'];
}

/** Presets whose metric has a breakdown. Mirrors CUSTOM_CARD_PRESETS, which client code cannot import. */
export const PRESETS_WITH_BREAKDOWN: readonly string[] = ['headcount-by-level'];

/**
 * The settings that differ from the defaults, or undefined when none do, so a
 * card nobody restyled keeps the same saved config. Unreadable specs count as
 * no settings.
 */
export function compactVisual(raw: unknown): VisualSpec | undefined {
  const parsed = visualSpecSchema.safeParse(raw ?? {});
  if (!parsed.success) return undefined;
  const { chart, sort, limit, color, showTotal, showValues } = parsed.data;
  const spec: VisualSpec = {
    ...(chart && chart !== 'auto' ? { chart } : {}),
    ...(sort && sort !== 'largest' ? { sort } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(color && color !== 'teal' ? { color } : {}),
    ...(showTotal === false ? { showTotal } : {}),
    ...(showValues !== undefined ? { showValues } : {}),
  };
  return Object.keys(spec).length ? spec : undefined;
}

export interface ResolvedVisual {
  chart: Exclude<ChartType, 'auto'>;
  /** `other` marks the part that stands for every group not named. */
  points: Array<{ label: string; value: number; other?: true }>;
  /** The points are periods, oldest first, rather than groups. */
  isTime: boolean;
  /** Says what the limit left out, so a short chart is never mistaken for all of it. */
  leftOut: string | null;
  colors: readonly string[];
  showTotal: boolean;
  showValues: boolean;
}

/** What a card draws for this result. A chart the data cannot support falls back to one it can. */
export function resolveVisual(raw: unknown, result: Breakdown): ResolvedVisual {
  const spec = compactVisual(raw) ?? {};
  const all = result.breakdown ?? [];
  const isTime = result.breakdownKind === 'time';

  let chart: ResolvedVisual['chart'];
  if (!all.length || spec.chart === 'number') chart = 'number';
  else if (!spec.chart || spec.chart === 'auto') chart = isTime ? 'column' : 'bar';
  // A line between unrelated groups would show a trend that is not there, and a
  // donut of averages would show parts of a whole that does not exist.
  else if (chartsFor(result).includes(spec.chart)) chart = spec.chart;
  else chart = isTime ? 'column' : 'bar';
  const parts = chart === 'donut' || chart === 'share';

  const limit = spec.limit ?? (isTime ? DEFAULT_PERIODS : DEFAULT_CATEGORIES);
  let points: ResolvedVisual['points'] = [];
  if (chart !== 'number') {
    if (isTime) points = all.slice(-limit);
    else if (parts) {
      // Always the whole: a part that was left out would make the others look bigger.
      const sorted = all.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
      const named = sorted.length <= NAMED_PARTS + 1 ? sorted : sorted.slice(0, NAMED_PARTS);
      const rest = sorted.slice(named.length);
      points = named;
      if (rest.length) {
        points = [...named, { label: `Other (${rest.length})`, value: rest.reduce((sum, b) => sum + b.value, 0), other: true }];
      }
    }
    else {
      const sorted = [...all].sort(
        spec.sort === 'name'
          ? (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })
          : spec.sort === 'smallest'
            ? (a, b) => a.value - b.value
            : (a, b) => b.value - a.value,
      );
      points = sorted.slice(0, limit);
    }
  }

  const hidden = chart === 'number' || parts ? 0 : all.length - points.length;
  return {
    chart,
    points,
    isTime,
    leftOut: hidden <= 0 ? null : isTime ? `Latest ${points.length} of ${all.length} periods` : `${hidden} more not shown`,
    colors: VISUAL_RAMPS[spec.color ?? 'teal'],
    // Without a chart the number is all there is to show.
    showTotal: chart === 'number' || spec.showTotal !== false,
    showValues: spec.showValues ?? (chart === 'bar' || parts),
  };
}

/** A breakdown value with the metric's unit; `compact` shortens large numbers for axes and labels. */
export function formatVisualValue(value: number, format: MetricResult['valueFormat'], compact = false): string {
  const short = compact && Math.abs(value) >= 10_000;
  const options: Intl.NumberFormatOptions = short
    ? { notation: 'compact', maximumFractionDigits: 1 }
    : { maximumFractionDigits: format === 'currency' ? 0 : 2 };
  if (format === 'currency') {
    return new Intl.NumberFormat('en-US', { ...options, style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(value);
  }
  const text = new Intl.NumberFormat('en-US', options).format(value);
  return format === 'percent' ? `${text}%` : text;
}
