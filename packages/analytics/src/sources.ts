import { z } from 'zod';
import { prisma, DIMENSION_LABELS } from '@koora/db';
import { builtinFilterScope, fieldFiltersSchema, type FieldFilter } from './filters';
import {
  CUSTOM_CARD_PRESETS,
  METRIC_FIELDS,
  fieldsUsedBy,
  getMetricFields,
  isDatasetModel,
  dimensionFieldFor,
  modelLabelFor,
  resolveMetricWindow,
  type MetricFieldRegistry,
  validateMetricConfig,
  type MetricConfig,
  type MetricFilter,
  type MetricModel,
  type CoreModel,
  MEMBER_ACCESS,
  RESTRICTED_FIELD_ERROR,
  restrictedFieldsUsed,
  applyDashboardFilters,
  personalNames,
  type MetricAccess,
} from './metrics';
import { readableFormula } from './calculated';
import { MIN_GROUP_SIZE } from './flow';
import { listDatasetLinks } from './relationships';

// ── Metric source description ────────────────────────────────────────────────
// "Show the source of every number": for any KPI or custom card, describe how
// the number is calculated (formula, filters, date window) and where its rows
// came from (datasets, data sources, last sync). Counts only, never people.

export const BUILTIN_SOURCE_METRICS = ['headcount', 'hires', 'attrition', 'timeToFill', 'offerAcceptance'] as const;
export type BuiltinSourceMetric = (typeof BUILTIN_SOURCE_METRICS)[number];

/** The dashboard filters in force on the card. */
const sourceFilters = {
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  departments: z.array(z.string().min(1).max(200)).max(50).optional(),
  filters: fieldFiltersSchema.optional(),
};

export const metricSourceRequestSchema = z.union([
  z.object({
    kind: z.literal('builtin'),
    metric: z.enum(BUILTIN_SOURCE_METRICS),
    ...sourceFilters,
  }),
  z.object({
    kind: z.literal('custom'),
    config: z.unknown().optional(),
    metricKey: z.string().max(100).optional(),
    title: z.string().max(200).optional(),
    ...sourceFilters,
  }),
]);
export type MetricSourceRequest = z.infer<typeof metricSourceRequestSchema>;

export interface SourceDataset {
  model: MetricModel;
  label: string;
  /** Rows of this dataset in the organisation, before the metric's filters. */
  rows: number;
}

export interface SourceSystem {
  id: string;
  name: string;
  kind: string;
  status: string;
  lastSyncedAt: string | null;
  /** Rows this source contributed to the datasets above. */
  rows: number;
}

export interface MetricSource {
  title: string;
  formula: string;
  /** Short facts about the calculation, e.g. Aggregation: Average. */
  details: Array<{ label: string; value: string }>;
  filters: string[];
  window: string | null;
  notes: string[];
  datasets: SourceDataset[];
  sources: SourceSystem[];
  /** Rows entered by hand or from before sources were tracked. */
  unlinkedRows: number;
  lastSyncedAt: string | null;
}

export class MetricSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MetricSourceError';
  }
}


const DATE_WINDOW_LABELS: Record<string, string> = {
  last_7: 'Last 7 days',
  last_30: 'Last 30 days',
  last_90: 'Last 90 days',
  last_365: 'Last 365 days',
  this_year: 'This year so far',
  all_time: 'All time',
};

const OPERATOR_LABELS: Record<string, string> = {
  equals: 'is',
  not_equals: 'is not',
  in: 'is one of',
  not_in: 'is none of',
  contains: 'contains',
  greater_than: 'is more than',
  less_than: 'is less than',
  between: 'is between',
  is_null: 'is empty',
  is_not_null: 'is set',
};

const DATE_OPERATOR_LABELS: Record<string, string> = { ...OPERATOR_LABELS, greater_than: 'is after', less_than: 'is before' };

const AGG_LABELS: Record<string, string> = {
  count: 'Count',
  sum: 'Sum',
  average: 'Average',
  min: 'Minimum',
  max: 'Maximum',
  rate: 'Rate',
  distinct_count: 'Distinct count',
  ratio: 'Ratio',
};

/** One side of a formula, e.g. "number of employees where Status is Active". */
export function describePart(
  aggregation: string,
  fieldKey: string,
  filters: MetricFilter[],
  fields: MetricFieldRegistry,
  averaged = false,
): string {
  const field = fields[fieldKey];
  if (field?.headcount) {
    const who = filters.length ? ` of employees where ${filters.map((f) => describeFilter(f, fields)).join(' and ')}` : '';
    return averaged ? `average of headcount${who} at the start and at the end of the period` : `headcount${who} today`;
  }
  const rows = field ? modelLabelFor(field.model, fields).toLowerCase() : fieldKey;
  const where = filters.length ? ` where ${filters.map((f) => describeFilter(f, fields)).join(' and ')}` : '';
  switch (aggregation) {
    case 'count':
      return `number of ${rows}${where}`;
    case 'distinct_count':
      return `number of different ${field?.label.toLowerCase() ?? fieldKey} values across ${rows}${where}`;
    default:
      return `${(AGG_LABELS[aggregation] ?? aggregation).toLowerCase()} of ${field?.label.toLowerCase() ?? fieldKey} across ${rows}${where}`;
  }
}

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Koora's own codes as words: "FULL_TIME" as "Full time". */
export function humanValue(v: unknown): string {
  if (Array.isArray(v)) return v.map(humanValue).join(', ');
  if (typeof v === 'string') return v.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  return String(v);
}

/** One filter as a sentence fragment, e.g. "Department is Engineering". */
export function describeFilter(filter: MetricFilter, fields: MetricFieldRegistry = METRIC_FIELDS): string {
  const field = fields[filter.field];
  const label = field?.label ?? filter.field;
  const op = (field?.type === 'date' ? DATE_OPERATOR_LABELS : OPERATOR_LABELS)[filter.operator] ?? filter.operator;
  if (filter.operator === 'is_null' || filter.operator === 'is_not_null') return `${label} ${op}`;
  if (filter.operator === 'between' && Array.isArray(filter.value)) {
    return `${label} is between ${humanValue(filter.value[0])} and ${humanValue(filter.value[1])}`;
  }
  const value = field?.type === 'string' ? (Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value)) : humanValue(filter.value);
  return `${label} ${op} ${value}`;
}

/** Plain-language formula for a custom metric config. Pure, so it is tested without a database. */
export function describeMetricConfig(
  config: MetricConfig,
  fields: MetricFieldRegistry = METRIC_FIELDS,
): Pick<MetricSource, 'formula' | 'details' | 'filters' | 'window' | 'notes'> {
  const field = fields[config.field]!;
  const rows = modelLabelFor(field.model, fields).toLowerCase();
  const filters = config.filters.map((f) => describeFilter(f, fields));
  const scope = filters.length ? ` matching the filters` : '';

  let formula: string;
  switch (config.aggregation) {
    case 'count':
      formula = field.headcount
        ? `Number of employees${scope} whose start date is on or before today and who have no end date, or an end date after today.`
        : `Number of ${rows}${scope}.`;
      break;
    case 'rate': {
      const num = config.rateFilters.map((f) => describeFilter(f, fields)).join(' and ') || 'all rows';
      formula = `${modelLabelFor(field.model, fields)} where ${num}, divided by all ${rows}${scope}, × 100.`;
      break;
    }
    case 'distinct_count':
      formula = `Number of different ${field.label.toLowerCase()} values across ${rows}${scope}.`;
      break;
    case 'ratio': {
      const den = config.denominator!;
      const top = describePart(config.measure ?? 'count', config.field, config.filters, fields);
      const bottom = describePart(den.aggregation, den.field, den.filters, fields, Boolean(config.dateField));
      const sentence = `${top.charAt(0).toUpperCase()}${top.slice(1)}, divided by the ${bottom}${config.percent ? ', × 100' : ''}.`;
      formula = sentence;
      break;
    }
    default:
      formula = `${AGG_LABELS[config.aggregation]} of ${field.label.toLowerCase()} across ${rows}${scope}.`;
  }

  const details: MetricSource['details'] = [
    { label: 'Aggregation', value: AGG_LABELS[config.aggregation] },
    { label: 'Field', value: field.label },
  ];
  if (config.aggregation === 'ratio' && config.denominator) {
    details.push({ label: 'Divided by', value: fields[config.denominator.field]?.label ?? config.denominator.field });
    if (config.denominator.dateField) {
      details.push({ label: 'Divisor date field', value: fields[config.denominator.dateField]?.label ?? config.denominator.dateField });
    } else if (config.dateField && fields[config.denominator.field]?.headcount) {
      details.push({ label: 'Divisor window', value: 'Headcount at the start and at the end of the period, averaged' });
    } else if (config.dateField) {
      details.push({ label: 'Divisor window', value: 'Not limited by date: the divisor counts every matching row today' });
    }
  }
  if (config.groupBy) details.push({ label: 'Broken down by', value: fields[config.groupBy]?.label ?? config.groupBy });
  if (config.dimension) {
    // Name the field each dataset grouped by, so the join is visible.
    const models = [field.model, ...(config.aggregation === 'ratio' && config.denominator ? [fields[config.denominator.field]?.model] : [])];
    const via = [...new Set(models)]
      .flatMap((m) => (m ? [dimensionFieldFor(m, config.dimension!, fields)] : []))
      .flatMap((k) => (k && fields[k] ? [`${modelLabelFor(fields[k]!.model, fields)}: ${fields[k]!.label}`] : []));
    details.push({
      label: 'Broken down by',
      value: `${DIMENSION_LABELS[config.dimension]} (shared dimension${via.length ? `; ${via.join(', ')}` : ''})`,
    });
  }
  if (config.compareWith) details.push({ label: 'Compared with', value: fields[config.compareWith]?.label ?? config.compareWith });
  if (config.splitBy) details.push({ label: 'Then by', value: fields[config.splitBy]?.label ?? config.splitBy });
  if (config.dateLevel) details.push({ label: 'Dates grouped by', value: config.dateLevel.charAt(0).toUpperCase() + config.dateLevel.slice(1) });
  if (config.dateField) details.push({ label: 'Date field', value: fields[config.dateField]?.label ?? config.dateField });
  if (config.comparison?.type === 'previous_period') details.push({ label: 'Compared with', value: 'The previous period of the same length' });
  if (config.comparison?.type === 'target') details.push({ label: 'Compared with', value: `Target of ${config.comparison.target}` });

  const range = resolveMetricWindow(config);
  let window: string | null = null;
  if (range) {
    const label = config.dateWindow && config.dateWindow !== 'custom' ? `${DATE_WINDOW_LABELS[config.dateWindow]}: ` : '';
    window = `${label}${day(range.start)} to ${day(range.end)}`;
  } else if (config.dateField) {
    window = 'All time';
  } else if (field.headcount) {
    window = `As of ${day(new Date())}`;
  }

  const notes: string[] = [];
  if (config.aggregation === 'ratio' && config.denominator?.filters.length) {
    filters.push(...config.denominator.filters.map((f) => `Divisor: ${describeFilter(f, fields)}`));
  }
  if (config.aggregation === 'ratio') notes.push('When the divisor is zero the result is shown as —.');
  if (config.aggregation !== 'rate' && config.aggregation !== 'ratio' && filters.length === 0 && !field.headcount) notes.push('No filters: every row in the dataset counts.');
  if (field.headcount || (config.aggregation === 'ratio' && fields[config.denominator!.field]?.headcount)) {
    notes.push('People on leave count. Employees without a start date do not.');
  }
  const custom = [...new Set(fieldsUsedBy(config))].map((k) => fields[k]).filter((f) => f?.attribute);
  if (custom.length) {
    notes.push(
      `Uses custom ${custom.length === 1 ? 'field' : 'fields'} ${custom.map((f) => `"${f!.label}"`).join(', ')}, kept from imported columns. Rows with no value are left out of sums, averages and breakdowns.`,
    );
  }
  for (const f of new Set(fieldsUsedBy(config).map((k) => fields[k]))) {
    if (f?.calc) notes.push(`"${f.label}" is worked out for each row as: ${readableFormula(f.calc.formula, f.model, fields)}. Rows where it is empty are left out.`);
  }
  const read = fieldsUsedBy(config).flatMap((k) => fields[k] ?? []);
  if (read.some((f) => f.personal)) notes.push(`Koora shows ${personalNames(read)} only for ${MIN_GROUP_SIZE} people or more. Smaller groups are hidden, and so is a group that would give a smaller one away.`);
  if (read.some((f) => f.unit)) notes.push('Pay in different currencies, or paid at different intervals, is never added up or averaged together.');
  const links = new Map(fieldsUsedBy(config).flatMap((k) => (fields[k]?.related ? [[`${fields[k]!.related!.linkId}:${fields[k]!.related!.counts}`, fields[k]!] as const] : [])));
  for (const { model, related } of links.values()) {
    const { own, other, counts } = related!;
    notes.push(
      `Linked data: ${modelLabelFor(model, fields)} ${own.label} is matched with ${modelLabelFor(other.model, fields)} ${other.label}. ` +
        (counts ? 'A record with no linked rows counts as 0.' : 'Rows with no match have no value for the linked fields.'),
    );
  }
  return { formula, details, filters, window, notes };
}

interface BuiltinDescription {
  title: string;
  formula: string;
  details: MetricSource['details'];
  filters: string[];
  window: string | null;
  notes: string[];
  models: MetricModel[];
}

function departmentLine(departments?: readonly string[]): string[] {
  if (!departments?.length) return [];
  return [departments.length === 1 ? `Department is ${departments[0]}` : `Department is one of ${departments.join(', ')}`];
}

/** Dashboard filters on other fields, worded like the department line. */
function fieldFilterLines(filters: readonly FieldFilter[] | undefined, fields: MetricFieldRegistry): string[] {
  return (filters ?? []).map((f) =>
    describeFilter(
      f.values.length === 1
        ? { field: f.field, operator: 'equals', value: f.values[0] }
        : { field: f.field, operator: 'in', value: f.values },
      fields,
    ),
  );
}

function describeBuiltin(metric: BuiltinSourceMetric, from: Date, to: Date, departments?: readonly string[]): BuiltinDescription {
  const deptFilter = departmentLine(departments);
  const period = `${day(from)} to ${day(to)}`;
  switch (metric) {
    case 'headcount':
      return {
        title: 'Total Headcount',
        formula: 'Number of employees whose start date is on or before today and who have no end date, or an end date after today.',
        details: [{ label: 'Aggregation', value: 'Count' }, { label: 'Field', value: 'Employees' }],
        filters: deptFilter,
        window: `As of ${day(new Date())}`,
        notes: ['Always as of today: the dashboard dates do not apply.', 'Employees without a start date are not counted.'],
        models: ['employee'],
      };
    case 'hires':
      return {
        title: 'Hires',
        formula: 'Number of employees whose start date falls within the period.',
        details: [{ label: 'Aggregation', value: 'Count' }, { label: 'Date field', value: 'Start date' }],
        filters: deptFilter,
        window: period,
        notes: [],
        models: ['employee'],
      };
    case 'attrition':
      return {
        title: 'Attrition Rate',
        formula: 'Employees whose end date falls within the period, divided by the average of headcount at the start and at the end of the period, × 100.',
        details: [{ label: 'Aggregation', value: 'Rate' }, { label: 'Date field', value: 'End date' }],
        filters: deptFilter,
        window: period,
        notes: ['Shows 0 when there was no headcount at either end of the period.'],
        models: ['employee'],
      };
    case 'timeToFill':
      return {
        title: 'Avg Time to Fill',
        formula: 'Average number of whole days from a role opening to it being filled.',
        details: [{ label: 'Aggregation', value: 'Average' }, { label: 'Field', value: 'Days from opened to filled' }],
        filters: ['Role status is Filled', 'Role opened date is set', ...deptFilter],
        window: `Roles filled ${period}`,
        notes: ['Shows — when no roles were filled in the period.'],
        models: ['pipelineRole'],
      };
    case 'offerAcceptance':
      return {
        title: 'Offer Acceptance',
        formula: 'Offers accepted, divided by all offers extended in the period, × 100.',
        details: [{ label: 'Aggregation', value: 'Rate' }, { label: 'Date field', value: 'Offer extended date' }],
        filters: deptFilter,
        window: period,
        notes: ['Shows — when no offers were extended in the period.'],
        models: ['offer'],
      };
  }
}

async function datasetRows(organisationId: string, model: MetricModel): Promise<number> {
  if (isDatasetModel(model)) return prisma.datasetRow.count({ where: { organisationId, dataset: { organisationId, key: model } } });
  switch (model) {
    case 'employee':
      return prisma.employee.count({ where: { organisationId } });
    case 'pipelineRole':
      return prisma.pipelineRole.count({ where: { organisationId } });
    case 'application':
      return prisma.application.count({ where: { pipelineRole: { organisationId } } });
    case 'offer':
      return prisma.offer.count({ where: { organisationId } });
  }
}

/**
 * Which data sources fed these datasets. Employees and roles carry their
 * source directly; applications and offers arrive with their roles, so they
 * are traced to the roles' sources.
 */
async function sourceRows(organisationId: string, models: MetricModel[]): Promise<{ bySource: Map<string, number>; unlinked: number }> {
  const bySource = new Map<string, number>();
  let unlinked = 0;
  const add = (groups: Array<{ dataSourceId: string | null; _count: { _all: number } }>) => {
    for (const g of groups) {
      if (g.dataSourceId) bySource.set(g.dataSourceId, (bySource.get(g.dataSourceId) ?? 0) + g._count._all);
      else unlinked += g._count._all;
    }
  };
  if (models.includes('employee')) {
    const groups = await prisma.employee.groupBy({ by: ['dataSourceId'], where: { organisationId }, _count: { _all: true } });
    add(groups);
  }
  const custom = models.filter(isDatasetModel);
  if (custom.length) {
    const groups = await prisma.datasetRow.groupBy({
      by: ['dataSourceId'],
      where: { organisationId, dataset: { organisationId, key: { in: custom } } },
      _count: { _all: true },
    });
    add(groups);
  }
  if (models.some((m) => m !== 'employee' && !isDatasetModel(m))) {
    const groups = await prisma.pipelineRole.groupBy({ by: ['dataSourceId'], where: { organisationId }, _count: { _all: true } });
    add(groups);
  }
  return { bySource, unlinked };
}

/** Describes where a dashboard number comes from, scoped to one organisation. */
export async function describeMetricSource(
  organisationId: string,
  request: MetricSourceRequest,
  access: MetricAccess = MEMBER_ACCESS,
): Promise<MetricSource> {
  let described: BuiltinDescription;
  let fields: MetricFieldRegistry = METRIC_FIELDS;

  if (request.kind === 'builtin') {
    const to = request.to ?? new Date();
    const from = request.from ?? new Date(to.getTime() - 90 * 86_400_000);
    described = describeBuiltin(request.metric, from, to, request.departments);
    const fitted = await builtinFilterScope(organisationId, described.models[0] as CoreModel, request, access);
    described.filters.push(...fieldFilterLines(fitted.filters, fitted.fields));
    described.notes.push(...fitted.notes.map((n) => n.detail));
  } else {
    let raw = request.config;
    let title = request.title;
    if (raw === undefined) {
      const preset = CUSTOM_CARD_PRESETS[request.metricKey ?? 'active-headcount'];
      if (!preset) throw new MetricSourceError(`Unknown metricKey: ${request.metricKey}`);
      raw = preset.config;
      title ??= preset.label;
    }
    fields = await getMetricFields(organisationId);
    const checked = validateMetricConfig(raw, fields);
    if (!checked.ok) throw new MetricSourceError(checked.error);
    if (!access.restricted && restrictedFieldsUsed(checked.config, fields).length) {
      throw new MetricSourceError(RESTRICTED_FIELD_ERROR);
    }
    // The card's number follows the dashboard filters, so its description does too.
    const applied = applyDashboardFilters(checked.config, fields, request, access);
    const own = describeMetricConfig(applied.config, fields);
    const related = fieldsUsedBy(checked.config).flatMap((k) => fields[k]?.related ?? []);
    const links = related.length ? await listDatasetLinks(organisationId, new Set(related.map((r) => r.linkId))) : [];
    const matches = links.flatMap(({ check, problem }) =>
      check
        ? [`${check.matched.toLocaleString()} of ${check.rows.toLocaleString()} ${check.from.dataset} records have a match in ${check.to.dataset}.${problem ? ` ${problem}` : ''}`]
        : [],
    );
    described = {
      title: title ?? 'Custom metric',
      ...own,
      filters: [...own.filters, ...departmentLine(applied.departments), ...fieldFilterLines(applied.filters, fields)],
      notes: [...own.notes.filter((n) => !((applied.departments || applied.filters) && n.startsWith('No filters:'))), ...matches, ...applied.notes.map((n) => n.detail)],
      models: [
        ...new Set([
          checked.field.model,
          ...(checked.config.denominator ? [fields[checked.config.denominator.field]!.model] : []),
          ...related.map((r) => r.other.model),
        ]),
      ],
    };
  }

  const models = described.models;
  const [counts, rows] = await Promise.all([
    Promise.all(models.map((m) => datasetRows(organisationId, m))),
    sourceRows(organisationId, models),
  ]);

  const dataSources = rows.bySource.size
    ? await prisma.dataSource.findMany({
        where: { organisationId, id: { in: [...rows.bySource.keys()] } },
        select: { id: true, name: true, kind: true, status: true, lastSyncedAt: true },
        orderBy: { name: 'asc' },
      })
    : [];

  const sources: SourceSystem[] = dataSources.map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    status: s.status,
    lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
    rows: rows.bySource.get(s.id) ?? 0,
  }));
  const lastSyncedAt = sources.reduce<string | null>((max, s) => (s.lastSyncedAt && (!max || s.lastSyncedAt > max) ? s.lastSyncedAt : max), null);

  return {
    title: described.title,
    formula: described.formula,
    details: described.details,
    filters: described.filters,
    window: described.window,
    notes: described.notes,
    datasets: models.map((model, i) => ({ model, label: modelLabelFor(model, fields), rows: counts[i] })),
    sources,
    unlinkedRows: rows.unlinked,
    lastSyncedAt,
  };
}
