// "What else should I track?" (D3.4). Works out metrics the organisation's own
// fields can answer and its dashboard does not show yet. The candidates come
// from fixed rules and each one is run first, so the agent only offers cards
// that have data behind them.

import { z } from 'zod';
import {
  CUSTOM_CARD_PRESETS,
  MEMBER_ACCESS,
  countMissing,
  executeMetric,
  getDataQuality,
  getMetricFields,
  isKnownModel,
  metricConfigSchema,
  modelLabelFor,
  restrictedFieldsUsed,
  visibleFields,
  type MetricConfig,
  type MetricField,
  type MetricFieldRegistry,
} from '@koora/analytics';
import type { LoopTool } from '@platform/ai';
import type { AgentContext } from './tools';
import type { LayoutConfig, WidgetConfig } from './widgets';

const MAX_SUGGESTIONS = 10;
const MAX_DATASETS = 12;
const PER_DATASET = 8;
/** Metrics run at the same time: the database has few connections. */
const AT_ONCE = 4;

/** The metric a custom card shows, whether written out or a saved preset. */
export function cardMetric(config: WidgetConfig): { metric: MetricConfig; title?: string } | null {
  if (config.metricConfig) return { metric: config.metricConfig, title: config.title };
  const preset = config.metricKey ? CUSTOM_CARD_PRESETS[config.metricKey] : undefined;
  return preset ? { metric: metricConfigSchema.parse(preset.config), title: config.title ?? preset.label } : null;
}

/** The field that counts a dataset's records. */
export function countFieldOf(model: string, fields: MetricFieldRegistry): string | undefined {
  return Object.entries(fields).find(
    ([, f]) => f.model === model && f.column === null && f.aggregations.includes('count') && !f.headcount && !f.related,
  )?.[0];
}

export interface MetricIdea {
  title: string;
  dataset: string;
  why: string;
  metricConfig: MetricConfig;
}

/** What a built-in widget already covers, as the key `signature` gives. */
const BUILT_IN: Record<string, string[]> = {
  'kpi-headcount': ['employee.headcount||'],
  'kpi-hires': ['employee.count||employee.startDate'],
  'kpi-attrition': ['employee.count:ratio||employee.endDate'],
  'kpi-offer-acceptance': ['offer.count:rate||offer.extendedAt'],
  'chart-department-breakdown': ['employee.headcount|employee.department|'],
  'chart-location-breakdown': ['employee.headcount|employee.location|'],
  'chart-workforce-mix': ['employee.headcount|employee.employmentType|', 'employee.headcount|employee.level|'],
  'chart-pipeline-funnel': ['application.count|application.stage|'],
  'chart-hires-vs-attrition': ['employee.count|employee.startDate|'],
};

/** Cards with the same signature show the same thing, give or take a period or filter. */
export function signature(c: MetricConfig): string {
  const how = c.aggregation === 'count' ? '' : `:${c.aggregation}`;
  return `${c.field}${how}|${c.groupBy ?? ''}|${c.groupBy ? '' : (c.dateField ?? '')}`;
}

export function trackedSignatures(layout: LayoutConfig): Set<string> {
  return new Set(
    layout.widgets.flatMap((w) => {
      const card = cardMetric(w.config);
      return card ? [signature(card.metric)] : (BUILT_IN[w.widgetType] ?? []);
    }),
  );
}

/** Numbers that make no sense added up. */
const AVERAGED = /\b(age|rate|ratio|percent|percentage|score|rating|average|avg|mean|price|salary|pay|wage|days|hours per|per)\b|%/i;

/** Metrics a dataset's fields can answer, most useful first. Pure. */
export function ideasFor(model: string, fields: MetricFieldRegistry): MetricIdea[] {
  const own = Object.entries(fields).filter(([, f]) => f.model === model && !f.related);
  const dataset = modelLabelFor(model as MetricField['model'], fields);
  const count = own.find(([, f]) => f.headcount)?.[0] ?? countFieldOf(model, fields);
  if (!count) return [];
  const rows = countFieldOf(model, fields) ?? count;
  const make = (title: string, why: string, config: object): MetricIdea => ({
    title,
    dataset,
    why,
    metricConfig: metricConfigSchema.parse({ filters: [], rateFilters: [], ...config }),
  });
  const what = dataset.toLowerCase();
  const date = own.find(([, f]) => f.type === 'date' && f.grain)?.[0] ?? own.find(([, f]) => f.type === 'date' && !f.calc)?.[0];
  const groups = own.filter(([, f]) => f.groupable && (f.type === 'enum' || f.type === 'string') && f.dimension !== 'employee' && f.dimension !== 'manager');
  const numbers = own.filter(([, f]) => f.type === 'number' && f.aggregations.includes('average'));

  const trends: MetricIdea[] = [];
  const splits: MetricIdea[] = [];
  const totals: MetricIdea[] = [];
  for (const [key, f] of numbers.slice(0, 4)) {
    const averaged = AVERAGED.test(f.label) || f.format === 'percent' || !f.aggregations.includes('sum');
    const aggregation = averaged ? 'average' : 'sum';
    const name = `${averaged ? 'Average' : 'Total'} ${f.label.toLowerCase()}`;
    totals.push(make(name, `${f.label} is a number on every record of ${dataset}.`, { field: key, aggregation }));
    if (date) trends.push(make(`${name} by month`, `${dataset} has a date, so the trend can be followed.`, { field: key, aggregation, groupBy: date, dateLevel: 'month' }));
    if (groups[0]) splits.push(make(`${name} by ${groups[0][1].label.toLowerCase()}`, `Shows which ${groups[0][1].label.toLowerCase()} stands out.`, { field: key, aggregation, groupBy: groups[0][0] }));
  }
  for (const [key, f] of groups.slice(0, 4)) {
    splits.push(make(`${dataset} by ${f.label.toLowerCase()}`, `Shows how ${what} split by ${f.label.toLowerCase()}.`, { field: count, aggregation: 'count', groupBy: key }));
  }
  if (date) trends.push(make(`${dataset} by month of ${fields[date]!.label.toLowerCase()}`, 'Shows whether the number is rising or falling.', { field: rows, aggregation: 'count', groupBy: date, dateLevel: 'month' }));

  // One of each kind in turn, so a dataset with many numbers does not offer only totals.
  const out: MetricIdea[] = [];
  for (let i = 0; i < 8; i++) for (const list of [trends, splits, totals]) if (list[i]) out.push(list[i]!);
  return out;
}

/** Keeps what has something to show, and what it showed. */
async function tryIdea(organisationId: string, idea: MetricIdea): Promise<(MetricIdea & { shows: { value: string; groups?: number } }) | null> {
  const result = await executeMetric(organisationId, idea.metricConfig);
  if (result.error || !result.value) return null;
  const groups = result.breakdown?.length;
  if (idea.metricConfig.groupBy) {
    // One bar says nothing, and a bar for every record is a name or an ID.
    const isDate = Boolean(idea.metricConfig.dateLevel);
    if (!groups || groups < 2 || (!isDate && groups > 25)) return null;
  }
  return { ...idea, shows: { value: result.formattedValue, ...(groups ? { groups } : {}) } };
}

export async function suggestMetrics(
  ctx: Pick<AgentContext, 'organisationId' | 'orgMetrics' | 'layout'>,
  entity?: string,
): Promise<{ suggestions: Array<MetricIdea & { shows: { value: string; groups?: number } }>; alreadyShown: number }> {
  const all = await getMetricFields(ctx.organisationId);
  const fields = visibleFields(all, MEMBER_ACCESS);
  if (entity && !isKnownModel(entity, fields)) throw new Error(`Unknown dataset: ${entity}. Call list_datasets.`);
  const tracked = trackedSignatures(ctx.layout);

  // Metrics someone already chose or approved come before ones made up from fields.
  const known: MetricIdea[] = [
    ...ctx.orgMetrics.map((m) => ({ title: m.name, why: 'An approved metric of this organisation.', config: m.config })),
    ...Object.values(CUSTOM_CARD_PRESETS).map((p) => ({ title: p.label, why: 'A standard people metric.', config: metricConfigSchema.parse(p.config) })),
  ].flatMap(({ title, why, config }) => {
    const model = fields[config.field]?.model;
    return model ? [{ title, why, dataset: modelLabelFor(model, fields), metricConfig: config }] : [];
  });

  // An organisation's own datasets come first: built-in cards already cover people.
  const models = [...new Set(Object.values(fields).map((f) => f.model))]
    .filter((m) => isKnownModel(m, fields) && (!entity || m === entity))
    .sort((a, b) => Number(b.startsWith('ds_')) - Number(a.startsWith('ds_')))
    .slice(0, MAX_DATASETS);
  const lists = [
    ...models.map((m) => ideasFor(m, fields).slice(0, PER_DATASET)),
    known.filter((k) => !entity || fields[k.metricConfig.field]?.model === entity),
  ];
  const seen = new Set<string>();
  let alreadyShown = 0;
  const queue: MetricIdea[] = [];
  for (let i = 0; lists.some((l) => l[i]); i++) {
    for (const idea of lists.flatMap((l) => l[i] ?? [])) {
      const key = signature(idea.metricConfig);
      if (seen.has(key) || restrictedFieldsUsed(idea.metricConfig, all).length) continue;
      seen.add(key);
      if (tracked.has(key)) alreadyShown++;
      else queue.push(idea);
    }
  }

  const suggestions = [];
  for (let i = 0; i < queue.length && suggestions.length < MAX_SUGGESTIONS; i += AT_ONCE) {
    const tried = await Promise.all(queue.slice(i, i + AT_ONCE).map((idea) => tryIdea(ctx.organisationId, idea)));
    suggestions.push(...tried.filter((t) => t !== null));
  }
  return { suggestions: suggestions.slice(0, MAX_SUGGESTIONS), alreadyShown };
}

/** Added in buildTools; defineTool is passed in to avoid an import cycle. */
export function suggestTools(
  ctx: AgentContext,
  defineTool: <S extends z.ZodTypeAny>(name: string, description: string, schema: S, handler: (args: z.infer<S>) => Promise<unknown>) => LoopTool,
): LoopTool[] {
  return [
    defineTool(
      'suggest_metrics',
      'Finds metrics worth adding: ones the organisation has data for and the dashboard does not show yet. Each comes with what it shows now and a metricConfig for a custom-card.',
      z.object({ entity: z.string().optional().describe('Only this dataset, a model from list_datasets') }),
      async ({ entity }) => suggestMetrics(ctx, entity),
    ),
    defineTool(
      'check_data_quality',
      'Counts problems in the data: people with no start date, possible duplicates, values that could not be read, failed import rows and stale sources, and how many records of a dataset have each field empty. Counts only: it cannot say which records.',
      z.object({ entity: z.string().default('employee').describe('The dataset whose empty fields to count, a model from list_datasets') }),
      async ({ entity }) => {
        const fields = visibleFields(await getMetricFields(ctx.organisationId), MEMBER_ACCESS);
        const missing = await countMissing(ctx.organisationId, entity, fields);
        const report = await getDataQuality(ctx.organisationId);
        return {
          issues: report.issues.filter((i) => i.count > 0).map(({ title, count, impact, fix }) => ({ title, count, impact, fix })),
          emptyFields: missing,
          toSeeRecords: 'Owners and Admins can ask which records on the Data quality page.',
        };
      },
    ),
  ];
}
