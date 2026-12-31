import { isLayoutItem, type ChangeItem, type LayoutChangeItem } from '@koora/agent/layout';
import { recommendedChart, chartUnavailable, PRESETS_WITH_BREAKDOWN } from '@koora/agent/visual';
import { spreadsFor } from '@koora/analytics/src/spread';
import type { Aggregation, MetricField, MetricFilter } from '@koora/analytics';
import { CHART_LABELS } from '@/components/dashboard/CardAppearance';
import { DIMENSION_PREFIX, axisKind, type ZoneState } from './fieldZones';
import { AGGREGATION_LABELS, DATE_WINDOW_LABELS, DIMENSION_OPTIONS, OPERATOR_LABELS } from './metricFieldOptions';
import { WIDGET_REGISTRY, type WidgetConfig, type WidgetInstance } from './registry';

/**
 * What a custom card measures and how, in the words of the card builder
 * (D3.1), so a person can check what Koora made of their request.
 */
export interface SummaryLine {
  label: 'Value' | 'Compare with' | 'Break down by' | 'Then by' | 'Filters' | 'Period' | 'Chart' | 'Target';
  value: string;
  /** What it was before the change, when it changed. */
  before?: string;
}

type Fields = Record<string, MetricField>;

const none = 'None';

function filterText(filter: MetricFilter, fields: Fields): string {
  const label = fields[filter.field]?.label ?? filter.field;
  const operator = OPERATOR_LABELS[filter.operator];
  const { value } = filter;
  if (value === undefined || filter.operator === 'is_null' || filter.operator === 'is_not_null') return `${label} ${operator}`;
  return `${label} ${operator} ${Array.isArray(value) ? value.join(filter.operator === 'between' ? ' and ' : ', ') : value}`;
}

function measureText(aggregation: Aggregation, field: string, fields: Fields): string {
  const f = fields[field];
  // "Count of Employee count" says it twice.
  return aggregation === 'count' && f?.column === null ? f.label : `${AGGREGATION_LABELS[aggregation]} of ${f?.label ?? field}`;
}

export function cardSummary(config: WidgetConfig, fields: Fields): SummaryLine[] {
  const metric = config.metricConfig;
  const lines: SummaryLine[] = [];
  const target = config.target ? [{ label: 'Target' as const, value: `${config.target.value.toLocaleString('en')}, ${config.target.better} is better` }] : [];

  if (!metric) {
    const key = config.metricKey ?? 'active-headcount';
    const preset = WIDGET_REGISTRY['custom-card']!.configSchema.metricKey?.options?.find((o) => o.value === key)?.label ?? key;
    const rows = PRESETS_WITH_BREAKDOWN.includes(key) ? 'group' : 'none';
    return [
      { label: 'Value', value: `${preset} (ready-made metric)` },
      { label: 'Chart', value: CHART_LABELS[config.visual?.chart && config.visual.chart !== 'auto' ? config.visual.chart : recommendedChart({ rows, columns: 'none', additive: true })] },
      ...target,
    ];
  }

  const bottom = metric.aggregation === 'ratio' ? metric.denominator : undefined;
  lines.push({
    label: 'Value',
    value: bottom
      ? `${measureText(metric.measure ?? 'count', metric.field, fields)} ÷ ${measureText(bottom.aggregation, bottom.field, fields)}${metric.percent ? ', as %' : ''}`
      : measureText(metric.aggregation, metric.field, fields),
  });

  if (metric.compareWith) lines.push({ label: 'Compare with', value: fields[metric.compareWith]?.label ?? metric.compareWith });

  const breakdownText = (key: string | undefined) => {
    if (!key) return none;
    const label = fields[key]?.label ?? key;
    return fields[key]?.type === 'date' && metric.dateLevel ? `${label}, by ${metric.dateLevel}` : label;
  };
  const shared = DIMENSION_OPTIONS.find((d) => d.value === metric.dimension)?.label;
  lines.push({ label: 'Break down by', value: shared ?? breakdownText(metric.groupBy) });
  if (metric.splitBy) lines.push({ label: 'Then by', value: breakdownText(metric.splitBy) });

  const list = (filters: MetricFilter[] | undefined) => (filters ?? []).map((f) => filterText(f, fields)).join('; ');
  const filters = [
    list(metric.filters),
    metric.aggregation === 'rate' && metric.rateFilters?.length ? `counted as a match when ${list(metric.rateFilters)}` : '',
    bottom?.filters?.length ? `divided by those where ${list(bottom.filters)}` : '',
  ].filter(Boolean);
  lines.push({ label: 'Filters', value: filters.join('; ') || none });

  const window = metric.dateWindow ?? 'all_time';
  const period =
    !metric.dateField || window === 'all_time'
      ? DATE_WINDOW_LABELS.all_time!
      : `${window === 'custom' ? `${metric.dateFrom ?? '…'} to ${metric.dateTo ?? '…'}` : DATE_WINDOW_LABELS[window]}, by ${fields[metric.dateField]?.label ?? metric.dateField}`;
  // Without this the period looks fixed, while the dashboard's dates replace it.
  lines.push({ label: 'Period', value: metric.dateField && !config.ignoreFilters ? `${period}, unless the dashboard sets dates` : period });

  const zones: ZoneState = { fields, field: metric.field, rows: metric.dimension ? `${DIMENSION_PREFIX}${metric.dimension}` : (metric.groupBy ?? ''), columns: metric.splitBy ?? '', crossDataset: false };
  const shape = {
    rows: axisKind(zones.rows, zones),
    columns: axisKind(zones.columns, zones),
    additive: metric.aggregation === 'count' || metric.aggregation === 'sum',
    target: config.target !== undefined,
    // The builder and the server decide who may see it; this only names what was chosen.
    spreads: spreadsFor(metric, fields, { restricted: true }),
  };
  const chart = config.visual?.chart ?? 'auto';
  lines.push({ label: 'Chart', value: CHART_LABELS[chart === 'auto' || chartUnavailable(chart, shape) ? recommendedChart(shape) : chart] });
  return [...lines, ...target];
}

/** The summary of a changed card, with what each line said before where it differs. */
export function changeSummary(before: WidgetConfig, after: WidgetConfig, fields: Fields): SummaryLine[] {
  const old = cardSummary(before, fields);
  const now = cardSummary(after, fields);
  const was = (label: string) => old.find((l) => l.label === label)?.value ?? none;
  const lines = now.map((l) => (was(l.label) === l.value ? l : { ...l, before: was(l.label) }));
  const gone = old.filter((l) => !now.some((n) => n.label === l.label)).map((l) => ({ label: l.label, value: none, before: l.value }));
  return [...lines, ...gone];
}

/** The card a change leaves behind, or null for a removal or a proposal. */
export function cardAfter(item: ChangeItem): WidgetInstance | null {
  return item.kind === 'add' ? item.widget : item.kind === 'update' ? item.after : null;
}

export interface SoleCard {
  widget: WidgetInstance;
  /** The card's own change, with any changes that only move other cards to make room. */
  itemIds: string[];
}

const onlyMoves = (item: LayoutChangeItem) => item.kind === 'update' && JSON.stringify(item.before.config) === JSON.stringify(item.after.config);

/** The one custom card these changes add or edit, or null when there is none or several. */
export function soleCard(items: ChangeItem[]): SoleCard | null {
  const layout = items.filter((i): i is LayoutChangeItem => isLayoutItem(i) && i.kind !== 'remove');
  const edited = layout.filter((i) => !onlyMoves(i));
  const widget = edited.length === 1 ? cardAfter(edited[0]!) : null;
  return widget?.widgetType === 'custom-card' ? { widget, itemIds: layout.map((i) => i.id) } : null;
}
