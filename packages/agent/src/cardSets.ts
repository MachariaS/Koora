// Ready-made dashboards for performance, pay and leave (F5), and one that
// follows people from hire to performance. They are made of ordinary cards,
// so each can be changed, explained and filtered like any other. A card whose
// column or link is missing is left out and named, never drawn empty. Pure.

import { customFieldKey, dimensionFieldFor, type MetricConfig, type MetricFieldRegistry, type MetricModel } from '@koora/analytics';
import { PURPOSE_NAMES, type DatasetPurpose, type DatasetRoles, type RoleKey } from '@koora/db';
import { GRID_COLUMNS, defaultSize, reflow } from './layout';
import type { VisualSpec } from './visual';
import { WIDGET_REGISTRY, newWidgetId, type LayoutConfig, type WidgetConfig, type WidgetInstance } from './widgets';

export interface CardSetDataset {
  /** The dataset's key, e.g. ds_reviews. */
  key: string;
  purpose: DatasetPurpose;
  roles: DatasetRoles;
}

export interface CardSet {
  name: string;
  layout: LayoutConfig;
  /** Cards that could not be made, each with what it needs. */
  leftOut: Array<{ title: string; needs: string }>;
}

interface Card {
  title: string;
  /** Out of 12 columns. */
  w: number;
  h: number;
  metric?: Partial<MetricConfig>;
  visual?: VisualSpec;
  /** What is missing, when there is no metric. */
  needs?: string;
}

const KPI = { w: 6, h: 2 };
const CHART = { w: 6, h: 4 };
const WIDE = { w: 12, h: 4 };

const NEEDS_EMPLOYEES = 'a link between these people and your employee list, or a column for it';

/** The cards of one dataset, with the parts they share. */
function partsOf(ds: CardSetDataset, fields: MetricFieldRegistry) {
  const key = (role: RoleKey) => {
    const column = ds.roles.columns[role];
    const field = column && customFieldKey(ds.key, column);
    return field && fields[field] ? field : undefined;
  };
  const latest = `${ds.key}.worked.latest`;
  const change = `${ds.key}.worked.change`;
  const own = Object.entries(fields).filter(([, f]) => f.model === ds.key);
  const person = key('person');
  /** A field of the person's own employee record. */
  const linked = (column: string) => own.find(([k, f]) => f.related?.own.key === person && k.endsWith(`.employee.${column}`))?.[0];
  /** A column of the dataset itself, by what it is called. */
  const named = (words: RegExp) => own.find(([, f]) => !f.related && !f.calc && f.groupable && f.type !== 'date' && words.test(f.label))?.[0];
  const department = dimensionFieldFor(ds.key as MetricModel, 'department', fields)
    ? ({ dimension: 'department' } as const)
    : by(named(/\b(department|dept|team|division|function)\b/i));
  return {
    key,
    count: `${ds.key}.count`,
    latest: fields[latest] ? [{ field: latest, operator: 'equals' as const, value: 'Yes' }] : [],
    change: fields[change] ? change : undefined,
    department,
    level: by(named(/\b(level|grade|band|seniority)\b/i) ?? linked('level')),
    started: linked('startDate'),
  };
}

const by = (groupBy: string | undefined) => (groupBy ? { groupBy } : undefined);

function performanceCards(ds: CardSetDataset, fields: MetricFieldRegistry): Card[] {
  const p = partsOf(ds, fields);
  const low = ds.roles.low ?? 2;
  const average = { field: p.key('rating')!, aggregation: 'average' as const, filters: p.latest };
  const history = { ...average, filters: [] };
  const [period, date] = [p.key('period'), p.key('date')];
  return [
    { title: 'Average rating', ...KPI, metric: average },
    {
      title: `Rated ${low} or below`,
      ...KPI,
      metric: { field: p.count, aggregation: 'rate', filters: p.latest, rateFilters: [{ field: average.field, operator: 'between', value: [0, low] }] },
    },
    { title: 'How ratings are spread', ...CHART, metric: average, visual: { chart: 'histogram' } },
    { title: 'Average rating by department', ...CHART, ...(p.department ? { metric: { ...average, ...p.department } } : { needs: NEEDS_EMPLOYEES }) },
    {
      title: `Average rating by ${period || !date ? 'review period' : 'quarter'}`,
      ...WIDE,
      ...(period ? { metric: { ...history, groupBy: period } } : date ? { metric: { ...history, groupBy: date, dateLevel: 'quarter' } } : { needs: 'a column for the review period or date' }),
    },
  ];
}

/** "KES, monthly": the title says it, because Koora shows pay as a plain number. */
const unitName = ({ currency, frequency }: DatasetRoles) => [currency, frequency?.toLowerCase()].filter(Boolean).join(', ');

function payCards(ds: CardSetDataset, fields: MetricFieldRegistry): Card[] {
  const p = partsOf(ds, fields);
  const unit = unitName(ds.roles);
  const titled = (title: string) => (unit ? `${title} (${unit})` : title);
  const only = (role: 'currency' | 'frequency', value: string | undefined) => {
    const field = p.key(role);
    return field && value ? [{ field, operator: 'equals' as const, value }] : [];
  };
  const average = {
    field: p.key('amount')!,
    aggregation: 'average' as const,
    filters: [...p.latest, ...only('currency', ds.roles.currency), ...only('frequency', ds.roles.frequency)],
  };
  const date = p.key('date');
  const change = p.change && date ? { field: p.change, aggregation: 'average' as const, filters: [] } : undefined;
  const needsDate = 'a column for when each pay took effect';
  return [
    { title: titled('Average pay'), ...KPI, metric: average },
    { title: 'Average pay change', ...KPI, ...(change ? { metric: { ...change, dateField: date } } : { needs: needsDate }) },
    { title: titled('Average pay by department'), ...CHART, ...(p.department ? { metric: { ...average, ...p.department } } : { needs: NEEDS_EMPLOYEES }) },
    { title: titled('Average pay by level'), ...CHART, ...(p.level ? { metric: { ...average, ...p.level } } : { needs: NEEDS_EMPLOYEES }) },
    { title: 'Average pay change by year', ...WIDE, ...(change ? { metric: { ...change, groupBy: date, dateLevel: 'year' } } : { needs: needsDate }) },
  ];
}

function leaveCards(ds: CardSetDataset, fields: MetricFieldRegistry): Card[] {
  const p = partsOf(ds, fields);
  const [status, type, date] = [p.key('status'), p.key('type'), p.key('date')!];
  const days = {
    field: p.key('days')!,
    aggregation: 'sum' as const,
    filters: status && ds.roles.taken?.length ? [{ field: status, operator: 'in' as const, value: ds.roles.taken }] : [],
    dateField: date,
  };
  return [
    { title: 'Days of leave', ...KPI, metric: days },
    { title: 'Days of leave per employee', ...KPI, metric: { ...days, aggregation: 'ratio', measure: 'sum', denominator: { field: 'employee.headcount', aggregation: 'count', filters: [] } } },
    { title: 'Days of leave by type', ...CHART, ...(type ? { metric: { ...days, groupBy: type } } : { needs: 'a column for the kind of leave' }) },
    { title: 'Days of leave by department', ...CHART, ...(p.department ? { metric: { ...days, ...p.department } } : { needs: NEEDS_EMPLOYEES }) },
    { title: 'Days of leave by month', ...WIDE, metric: { ...days, groupBy: date, dateLevel: 'month' } },
  ];
}

const SETS: Record<DatasetPurpose, { name: (ds: CardSetDataset) => string; cards: (ds: CardSetDataset, fields: MetricFieldRegistry) => Card[] }> = {
  performance: { name: () => 'Performance', cards: performanceCards },
  pay: { name: (ds) => (ds.roles.currency ? `Pay (${ds.roles.currency})` : 'Pay'), cards: payCards },
  leave: { name: () => 'Leave', cards: leaveCards },
};

function widgetOf({ title, metric, visual, w, h }: Card): WidgetInstance {
  const config: WidgetConfig = { title, metricConfig: { filters: [], rateFilters: [], ...metric } as MetricConfig, ...(visual ? { visual } : {}) };
  return { id: newWidgetId(), widgetType: 'custom-card', x: 0, y: 0, w, h, config };
}

/** Cards share their row evenly, so no gap shows where one was left out. */
function fillRows(widgets: WidgetInstance[]): WidgetInstance[] {
  return reflow(widgets).map((widget, _i, all) => {
    const row = all.filter((o) => o.y === widget.y);
    const w = GRID_COLUMNS / row.length;
    return { ...widget, w, x: row.indexOf(widget) * w };
  });
}

/** The dashboard for one dataset, once someone has said which column is which. */
export function cardSetFor(ds: CardSetDataset, fields: MetricFieldRegistry): CardSet {
  const { name, cards } = SETS[ds.purpose];
  const all = cards(ds, fields);
  return {
    name: name(ds),
    layout: { widgets: fillRows(all.filter((c) => c.metric).map(widgetOf)) },
    leftOut: all.flatMap((c) => (c.needs ? [{ title: c.title, needs: c.needs }] : [])),
  };
}

// ── From hire to performance ─────────────────────────────────────────────────

/** How many records the organisation has of each kind. */
export interface JourneyFacts {
  employees: number;
  roles: number;
  applications: number;
  offers: number;
}

export const JOURNEY_NAME = 'From hire to performance';

function ratingByYearHired(ds: CardSetDataset, fields: MetricFieldRegistry): Card {
  const p = partsOf(ds, fields);
  const title = 'Average rating by year hired';
  return p.started
    ? { title, ...CHART, metric: { field: p.key('rating')!, aggregation: 'average', filters: p.latest, groupBy: p.started, dateLevel: 'year' } }
    : { title, ...CHART, needs: 'a link between these people and your employee list' };
}

/**
 * Follows people from applying to how they are rated, with whatever the
 * organisation has. Null when it has nothing to show. Pay is added only for
 * someone who may see it.
 */
export function journeySet(facts: JourneyFacts, datasets: readonly CardSetDataset[], fields: MetricFieldRegistry, seesPay: boolean): CardSet | null {
  const widgets: WidgetInstance[] = [];
  const leftOut: CardSet['leftOut'] = [];
  const builtIn = (widgetType: string, records: number, needs: string, size = defaultSize(widgetType)) => {
    if (records) widgets.push({ id: newWidgetId(), widgetType, x: 0, y: 0, ...size, config: {} });
    else leftOut.push({ title: WIDGET_REGISTRY[widgetType]!.name, needs });
  };
  const fromSet = (purpose: DatasetPurpose, title: string, make = (ds: CardSetDataset) => SETS[purpose].cards(ds, fields).find((c) => c.title === title)) => {
    const ds = datasets.find((d) => d.purpose === purpose);
    const card = ds && make(ds);
    if (card?.metric) widgets.push(widgetOf({ ...card, ...CHART }));
    else leftOut.push({ title, needs: card?.needs ?? `a dataset of ${PURPOSE_NAMES[purpose].toLowerCase()}` });
  };

  const third = { w: 4, h: 2 };
  builtIn('kpi-time-to-fill', facts.roles, 'your jobs', third);
  builtIn('kpi-offer-acceptance', facts.offers, 'your offers', third);
  builtIn('kpi-hires', facts.employees, 'your employee list', third);
  builtIn('chart-pipeline-funnel', facts.applications, 'your applications');
  builtIn('chart-retention-cohorts', facts.employees, 'your employee list');
  fromSet('performance', 'Average rating by year hired', (ds) => ratingByYearHired(ds, fields));
  fromSet('performance', 'Average rating by department');
  if (seesPay) fromSet('pay', 'Average pay change by year');
  fromSet('leave', 'Days of leave by month');

  return widgets.length ? { name: JOURNEY_NAME, layout: { widgets: fillRows(widgets) }, leftOut } : null;
}
