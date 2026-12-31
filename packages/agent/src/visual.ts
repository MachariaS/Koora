// The visual spec (D2): how a card draws its result, kept apart from what it
// measures. The card builder, Ask Koora, the dashboard and shared or printed
// copies all read this one definition. No database access, so client
// components may import it as '@koora/agent/visual'.

import type { MetricResult } from '@koora/analytics';
import { SPREAD_KINDS, type SpreadKind } from '@koora/analytics/src/spread';
import { z } from 'zod';

export const CHART_TYPES = ['auto', 'number', 'gauge', 'bar', 'column', 'line', 'area', 'donut', 'share', 'treemap', 'funnel', 'stacked', 'stacked100', 'stacked_area', 'grouped', 'pivot', 'heatmap', 'histogram', 'box', 'scatter'] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const VISUAL_SORTS = ['largest', 'smallest', 'name'] as const;
export const VISUAL_COLORS = ['teal', 'blue', 'amber'] as const;

export const MAX_VISUAL_LIMIT = 50;
export const MAX_FORECAST = 12;
const DEFAULT_CATEGORIES = 6;
const DEFAULT_PERIODS = 24;
/** A donut or share bar names this many groups; the rest become one "Other" part. */
const NAMED_PARTS = 5;
/** Pivot tables hold more than charts before they stop being readable. */
const DEFAULT_PIVOT_ROWS = 20;
const MAX_PIVOT_COLUMNS = 24;
/** A treemap has room for more named boxes than a donut has slices. */
const DEFAULT_TREEMAP_PARTS = 12;

export const visualSpecSchema = z.object({
  chart: z
    .enum(CHART_TYPES)
    .optional()
    .describe('auto: columns for a breakdown by period, bars otherwise. number: no chart. gauge: a dial from 0 towards the card\'s target; needs a target and no breakdown. line, area: only for a breakdown by period. donut, share (one bar split into parts of 100%), treemap (boxes sized by value, for many groups) and funnel (stages largest first, with the drop between each): only for counts or sums by group, never averages or rates. The rest need metricConfig.splitBy: stacked, stacked100 (each bar is 100%), stacked_area (periods only) for counts or sums; grouped (side by side), pivot (a table with totals) and heatmap (a grid shaded by value, e.g. departments by month) for any measure; line then draws one line per splitBy value. histogram (how records spread over a number), box (its middle and range in each group; needs groupBy) and scatter (two numbers, a dot per record; needs metricConfig.compareWith) need the average of a number field, e.g. employee.tenureYears'),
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
  insights: z.boolean().optional().describe('false hides the marks on unusual periods, trend breaks and new highs or lows. Only for a breakdown by period'),
  forecast: z
    .number()
    .int()
    .min(1)
    .max(MAX_FORECAST)
    .optional()
    .describe('How many periods ahead to draw a forecast with its likely range, e.g. 3. Only for column, line and area charts of one breakdown by period; needs about 9 complete periods'),
});
export type VisualSpec = z.infer<typeof visualSpecSchema>;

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
export const PART_COLORS = ['#0D9488', '#3B82F6', '#D97706', '#7C3AED', '#EC4899'] as const;
export const OTHER_COLOR = '#737373';

type Breakdown = Pick<MetricResult, 'breakdown' | 'breakdownKind' | 'additive' | 'split' | 'canSpread' | 'spread'>;

type Axis = 'none' | 'group' | 'time';
/** What a chart has to draw: the first breakdown, the second, and whether the parts add up to a whole. */
export interface ChartShape {
  rows: Axis;
  columns: Axis;
  additive: boolean;
  /** The card has a target, which a gauge needs. */
  target?: boolean;
  /** The charts of single values this metric and reader may have. */
  spreads?: readonly SpreadKind[];
}

/** Whether a chart draws how single values are spread, which the server works out on request. */
export const isSpread = (chart: ChartType | undefined): chart is SpreadKind => (SPREAD_KINDS as readonly string[]).includes(chart ?? '');

/** Charts that draw the second breakdown. A line chart does too when there is one. */
const SPLIT_CHARTS: readonly ChartType[] = ['stacked', 'stacked100', 'stacked_area', 'grouped', 'pivot', 'heatmap'];
/** Charts that draw a table of rows by columns rather than marks, so nothing is folded into "Other". */
const GRID_CHARTS: readonly ChartType[] = ['pivot', 'heatmap'];
/** Charts that draw parts of one whole. */
const WHOLE_CHARTS: readonly ChartType[] = ['donut', 'share', 'treemap', 'funnel'];
export const usesSplit = (chart: ChartType, shape: Pick<ChartShape, 'columns'>): boolean =>
  SPLIT_CHARTS.includes(chart) || (chart === 'line' && shape.columns === 'group');

/** Why a chart cannot show these fields, or undefined when it can. The builder shows the reason. */
export function chartUnavailable(chart: ChartType, { rows, columns, additive, target, spreads = [] }: ChartShape): string | undefined {
  if (chart === 'auto' || chart === 'number') return undefined;
  if (chart === 'gauge') {
    if (rows !== 'none') return 'Needs a single number: a gauge shows no breakdown';
    if (!target) return 'Needs a target';
    return undefined;
  }
  if (isSpread(chart)) {
    if (!spreads.length) return 'Needs the average of a number field. For pay, only Owners and Admins can see it';
    if (chart === 'scatter' && !spreads.includes('scatter')) return 'Needs a second number to compare with. For pay, only Owners and Admins can see it';
    if (chart === 'box' && rows === 'none') return 'Needs a breakdown';
    return undefined;
  }
  if (rows === 'none') return 'Needs a breakdown';
  if (SPLIT_CHARTS.includes(chart)) {
    if (columns === 'none') return 'Needs a second breakdown';
    if (GRID_CHARTS.includes(chart)) return undefined;
    if (columns === 'time') return 'Needs the date as the first breakdown, not the second';
    if (chart === 'stacked_area' && rows !== 'time') return 'Needs a breakdown by period';
    if (chart !== 'grouped' && !additive) return 'Needs a count or a sum: averages and rates cannot be stacked';
    return undefined;
  }
  if ((chart === 'line' || chart === 'area') && rows !== 'time') return 'Needs a breakdown by period';
  if (WHOLE_CHARTS.includes(chart)) {
    if (rows === 'time') return 'Needs a breakdown by group, not by period';
    if (!additive) return chart === 'funnel' ? 'Needs a count or a sum: a funnel shows how many reach each stage' : 'Needs a count or a sum: averages and rates do not add up to a whole';
  }
  return undefined;
}

/** The chart "Automatic" draws. */
export function recommendedChart({ rows, columns, additive }: ChartShape): Exclude<ChartType, 'auto'> {
  if (rows === 'none') return 'number';
  if (columns === 'time') return 'pivot';
  if (columns === 'group') return additive ? 'stacked' : rows === 'time' ? 'line' : 'grouped';
  return rows === 'time' ? 'column' : 'bar';
}

/** What else about the card decides its charts. */
export interface CardContext {
  /** The card has a target. */
  target?: boolean;
  /** The data cannot be asked for again, as on a share link, so only a spread already sent can be drawn. */
  fixed?: boolean;
}

function shapeOf(result: Breakdown, card: CardContext = {}): ChartShape {
  const all = result.breakdown ?? [];
  return {
    rows: !all.length ? 'none' : result.breakdownKind === 'time' ? 'time' : 'group',
    columns: !all.length || !result.split?.columns.length ? 'none' : (result.split.kind ?? 'group'),
    additive: result.additive === true && all.every((b) => b.value >= 0) && all.some((b) => b.value > 0),
    target: Boolean(card.target),
    spreads: (result.canSpread ?? []).filter((kind) => !card.fixed || kind === result.spread?.kind),
  };
}

/** Why a chart cannot show this result, or undefined when it can. */
export const chartUnavailableFor = (chart: ChartType, result: Breakdown, card: CardContext = {}): string | undefined =>
  chartUnavailable(chart, shapeOf(result, card));

/**
 * The charts this result can be drawn as, in menu order. Parts of a whole need
 * values that add up to one: counts and sums do, averages and rates do not.
 */
export function chartsFor(result: Breakdown, card: CardContext = {}): Array<Exclude<ChartType, 'auto'>> {
  const shape = shapeOf(result, card);
  const order = [
    ...(['stacked', 'stacked100', 'stacked_area', 'grouped', 'pivot', 'heatmap'] as const),
    ...(shape.rows === 'time' ? (['column', 'line', 'area', 'bar'] as const) : (['bar', 'column', 'donut', 'share', 'treemap', 'funnel'] as const)),
    ...SPREAD_KINDS,
    'gauge' as const,
    'number' as const,
  ];
  return order.filter((c) => !chartUnavailable(c, shape));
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
  const { chart, sort, limit, color, showTotal, showValues, insights, forecast } = parsed.data;
  const spec: VisualSpec = {
    ...(chart && chart !== 'auto' ? { chart } : {}),
    ...(sort && sort !== 'largest' ? { sort } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(color && color !== 'teal' ? { color } : {}),
    ...(showTotal === false ? { showTotal } : {}),
    ...(showValues !== undefined ? { showValues } : {}),
    ...(insights === false ? { insights } : {}),
    ...(forecast !== undefined ? { forecast } : {}),
  };
  return Object.keys(spec).length ? spec : undefined;
}

export interface VisualSeries {
  label: string;
  color: string;
  /** Stands for every series not named, so it cannot be clicked. */
  other?: true;
}

/** The second breakdown as drawn: a colour per series, or a column in a pivot table. */
export interface ResolvedSplit {
  series: VisualSeries[];
  /** One value per series, in the same order. null where there are no records to measure. */
  rows: Array<{ label: string; total: number; values: Array<number | null> }>;
  /** Each series over every row, including rows the limit leaves out. */
  totals: number[];
  total: number | null;
  additive: boolean;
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
  /** Set when the chart draws the second breakdown. */
  split?: ResolvedSplit;
}

/** `pivot` is true for charts drawn as a grid of rows by columns: a pivot table or a heatmap. */
function resolveSplit(split: NonNullable<MetricResult['split']>, points: ResolvedVisual['points'], pivot: boolean, whole: boolean) {
  const additive = whole && split.additive === true;
  let named = split.columns;
  let rest: typeof named = [];
  if (pivot) named = split.kind === 'time' ? named.slice(-MAX_PIVOT_COLUMNS) : named.slice(0, MAX_PIVOT_COLUMNS);
  else {
    if (named.length > NAMED_PARTS + 1) {
      // The largest are named. "Not set" is listed last whatever its size, so rank by value here.
      const top = new Set([...named].sort((a, b) => b.value - a.value).slice(0, NAMED_PARTS).map((c) => c.label));
      rest = named.filter((c) => !top.has(c.label));
      named = named.filter((c) => top.has(c.label));
    }
    // By name, not size: a filter that changes which is largest must not swap the colours.
    named = [...named].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  }

  const values = new Map<string, Map<string, number>>();
  for (const c of split.cells) {
    const row = values.get(c.row) ?? new Map<string, number>();
    values.set(c.row, row.set(c.column, c.value));
  }
  const series: VisualSeries[] = named.map((c, i) => ({ label: c.label, color: PART_COLORS[i] ?? OTHER_COLOR }));
  // Averages and rates cannot be added up into an "Other", so the rest is only counted in the note.
  const foldRest = rest.length > 0 && additive;
  if (foldRest) series.push({ label: `Other (${rest.length})`, color: OTHER_COLOR, other: true });

  const resolved: ResolvedSplit = {
    series,
    rows: points.map((p) => {
      const row = values.get(p.label);
      const own = named.map((c) => row?.get(c.label) ?? (additive && !pivot ? 0 : null));
      return {
        label: p.label,
        total: p.value,
        values: foldRest ? [...own, rest.reduce((sum, c) => sum + (row?.get(c.label) ?? 0), 0)] : own,
      };
    }),
    totals: [...named.map((c) => c.value), ...(foldRest ? [rest.reduce((sum, c) => sum + c.value, 0)] : [])],
    total: split.total,
    additive,
  };
  const hidden = pivot ? split.columns.length - named.length : foldRest ? 0 : rest.length;
  return { resolved, hidden };
}

/** What a card draws for this result. A chart the data cannot support falls back to one it can. */
export function resolveVisual(raw: unknown, result: Breakdown, card: CardContext = {}): ResolvedVisual {
  const spec = compactVisual(raw) ?? {};
  const all = result.breakdown ?? [];
  const isTime = result.breakdownKind === 'time';
  const shape = shapeOf(result, card);

  let chart: ResolvedVisual['chart'];
  if (spec.chart === 'gauge' && !chartUnavailable('gauge', shape)) chart = 'gauge';
  // Drawn only once the server has sent it; until then the card keeps a chart it can draw.
  else if (isSpread(spec.chart) && result.spread?.kind === spec.chart && !chartUnavailable(spec.chart, shape)) chart = spec.chart;
  else if (isSpread(spec.chart)) chart = recommendedChart(shape);
  else if (!all.length || spec.chart === 'number') chart = 'number';
  else if (!spec.chart || spec.chart === 'auto') chart = recommendedChart(shape);
  // A line between unrelated groups would show a trend that is not there, and a
  // donut of averages would show parts of a whole that does not exist.
  else if (chartsFor(result, card).includes(spec.chart)) chart = spec.chart;
  else chart = recommendedChart(shape);
  const parts = chart === 'donut' || chart === 'share' || chart === 'treemap';
  const grid = GRID_CHARTS.includes(chart);

  const limit = spec.limit ?? (isTime ? DEFAULT_PERIODS : grid ? DEFAULT_PIVOT_ROWS : DEFAULT_CATEGORIES);
  let points: ResolvedVisual['points'] = [];
  const pointless = chart === 'number' || chart === 'gauge' || isSpread(chart);
  if (!pointless) {
    if (isTime) points = all.slice(-limit);
    else if (parts) {
      // Always the whole: a part that was left out would make the others look bigger.
      const sorted = all.filter((b) => b.value > 0).sort((a, b) => b.value - a.value);
      const most = chart === 'treemap' ? (spec.limit ?? DEFAULT_TREEMAP_PARTS) : NAMED_PARTS;
      const named = sorted.length <= most + 1 ? sorted : sorted.slice(0, most);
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

  const hidden = pointless || parts ? 0 : all.length - points.length;
  const drawn = result.split && usesSplit(chart, shape) ? resolveSplit(result.split, points, grid, shape.additive) : null;
  const notes = [
    hidden <= 0 ? '' : isTime ? `Latest ${points.length} of ${all.length} periods` : `${hidden} more not shown`,
    drawn?.hidden ? `${drawn.hidden} more ${grid ? 'columns' : 'series'} not shown` : '',
    chart === 'pivot' && (hidden > 0 || drawn?.hidden) ? 'Totals include them' : '',
    drawn && result.split!.withoutRow
      ? `${result.split!.withoutRow.toLocaleString('en-US')} ${result.split!.withoutRow === 1 ? 'record has' : 'records have'} no value for this breakdown and ${result.split!.withoutRow === 1 ? 'is' : 'are'} left out`
      : '',
  ].filter(Boolean);
  return {
    chart,
    points,
    isTime,
    leftOut: notes.length ? notes.join('. ') : null,
    colors: VISUAL_RAMPS[spec.color ?? 'teal'],
    // Without a chart the number is all there is to show; a gauge writes it in its middle.
    showTotal: chart === 'number' || (chart !== 'gauge' && spec.showTotal !== false),
    showValues: spec.showValues ?? (chart === 'bar' || chart === 'funnel' || chart === 'heatmap' || chart === 'histogram' || chart === 'box' || parts),
    ...(drawn ? { split: drawn.resolved } : {}),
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
