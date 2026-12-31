import { z } from 'zod';
import {
  prisma,
  DIMENSIONS,
  dimensionAcceptsType,
  dimensionValueKey,
  isDatasetGrain,
  isDimension,
  periodLabel,
  type DatasetGrain,
  type Dimension,
} from '@koora/db';
import { DATASET_GRAINS } from '@koora/db/src/datasets';
import { ExpressionError, compileExpression, type CompiledExpression, type ExprType } from './expressions';
import { attachRelated, relatedFields, type DatasetLinkLike, type RelatedField } from './links';
import {
  filterKeyFor,
  fitFieldFilters,
  isCustomFieldKey,
  loadFilterScope,
  type FieldFilter,
  type FilterScope,
} from './filters';
import { boxes, histogram, measuresValues, scatter, spreadsFor, type Spread, type SpreadKind } from './spread';

// ── Field registry ───────────────────────────────────────────────────────────
// Whitelist of fields that the custom-card metric engine is allowed to query.
// Every MetricConfig is validated against this registry before any Prisma
// query is built — `field`, `groupBy`, `dateField` and every `filters[].field`
// must resolve here and (except for `field` itself) belong to the same model.

export type CoreModel = 'employee' | 'pipelineRole' | 'application' | 'offer';
/** A core record type, or a custom dataset's key such as "ds_clinic_visits" (F3.2). */
export type MetricModel = CoreModel | `ds_${string}`;
export type FieldValueType = 'number' | 'string' | 'enum' | 'date';
export type Aggregation = 'count' | 'sum' | 'average' | 'min' | 'max' | 'rate' | 'distinct_count' | 'ratio';

/** Aggregations one side of a ratio can use (F3.4). */
export const SIMPLE_AGGREGATIONS = ['count', 'sum', 'average', 'min', 'max', 'distinct_count'] as const;
export type SimpleAggregation = (typeof SIMPLE_AGGREGATIONS)[number];

export interface MetricField {
  label: string;
  model: MetricModel;
  /** Prisma column name, or null for the "count(*)" pseudo-field. */
  column: string | null;
  type: FieldValueType;
  /** Aggregations this field can be measured with. Empty for dimension-only fields. */
  aggregations: Aggregation[];
  groupable: boolean;
  filterable: boolean;
  enumValues?: string[];
  format?: 'number' | 'currency' | 'percent';
  /** Key inside the record's `attributes` JSON, for a custom field (F3.1). */
  attribute?: string;
  /** For a calculated field (D1.5): the fields its formula reads, and how to work it out for a record. */
  calc?: { formula: string; reads: string[]; run: (row: Row) => unknown };
  /** For a field that comes from a linked dataset (D1.4). */
  related?: RelatedField;
  /** Visible only to Owner and Admin once roles ship (F3.6). */
  restricted?: boolean;
  /** The dataset's name, for fields of a custom dataset (F3.2). */
  modelLabel?: string;
  /** For a dataset's time column: breakdowns group rows into periods of this size. */
  grain?: DatasetGrain;
  /** The shared dimension this field carries (F3.3), e.g. a clinic column is the location. */
  dimension?: Dimension;
  /** Counts people employed on a date (started, not yet left), like the built-in headcount. */
  headcount?: boolean;
}

/** A registry of fields: the built-in METRIC_FIELDS plus an organisation's custom fields. */
export type MetricFieldRegistry = Record<string, MetricField>;

/**
 * Built-in fields that carry a shared dimension (F3.3). An organisation links
 * its custom and dataset fields in the DimensionLink table; a dataset with a
 * built-in field for a dimension keeps it.
 */
export const BUILTIN_DIMENSION_LINKS: Record<string, Dimension> = {
  'employee.department': 'department',
  'employee.location': 'location',
  'pipelineRole.department': 'department',
};

const DAY_MS = 86_400_000;

/** Years from the start date to the end date, or to today. Null before someone has started. */
function tenureYears(row: Row): number | null {
  const start = row.startDate as Date | null;
  if (!start) return null;
  const days = ((row.endDate as Date | null) ?? new Date()).getTime() - start.getTime();
  return days < 0 ? null : Math.round((days / (365.25 * DAY_MS)) * 10) / 10;
}

/** Whole days from opening a role to filling it, counted as the Time to Fill card does. */
function daysToFill(row: Row): number | null {
  if (row.status !== 'FILLED' || !row.openedAt || !row.filledAt) return null;
  return Math.floor(((row.filledAt as Date).getTime() - (row.openedAt as Date).getTime()) / DAY_MS);
}

export const METRIC_FIELDS: Record<string, MetricField> = withBuiltinDimensions(withDistinctCount({
  'employee.count': { label: 'Employee count', model: 'employee', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'employee.headcount': { label: 'Headcount', model: 'employee', column: null, type: 'number', aggregations: ['count'], groupable: false, filterable: false, format: 'number', headcount: true },
  'employee.department': { label: 'Department', model: 'employee', column: 'department', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.level': { label: 'Level', model: 'employee', column: 'level', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.location': { label: 'Location', model: 'employee', column: 'location', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.employmentType': { label: 'Employment type', model: 'employee', column: 'employmentType', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'] },
  'employee.status': { label: 'Employee status', model: 'employee', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['ACTIVE', 'INACTIVE', 'ON_LEAVE'] },
  'employee.startDate': { label: 'Start date', model: 'employee', column: 'startDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.endDate': { label: 'End date', model: 'employee', column: 'endDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.tenureYears': { label: 'Length of service (years)', model: 'employee', column: null, type: 'number', aggregations: ['average', 'min', 'max'], groupable: false, filterable: true, format: 'number', calc: { formula: 'End date, or today, minus start date', reads: ['employee.startDate', 'employee.endDate'], run: tenureYears } },

  'pipelineRole.count': { label: 'Open role count', model: 'pipelineRole', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'pipelineRole.status': { label: 'Role status', model: 'pipelineRole', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['OPEN', 'FILLED', 'CLOSED', 'ON_HOLD'] },
  'pipelineRole.department': { label: 'Role department', model: 'pipelineRole', column: 'department', type: 'string', aggregations: [], groupable: true, filterable: true },
  'pipelineRole.openedAt': { label: 'Role opened date', model: 'pipelineRole', column: 'openedAt', type: 'date', aggregations: [], groupable: false, filterable: true },
  'pipelineRole.filledAt': { label: 'Role filled date', model: 'pipelineRole', column: 'filledAt', type: 'date', aggregations: [], groupable: false, filterable: true },
  'pipelineRole.daysToFill': { label: 'Days to fill', model: 'pipelineRole', column: null, type: 'number', aggregations: ['average', 'min', 'max'], groupable: false, filterable: true, format: 'number', calc: { formula: 'Filled date minus opened date, for filled roles', reads: ['pipelineRole.status', 'pipelineRole.openedAt', 'pipelineRole.filledAt'], run: daysToFill } },

  'application.count': { label: 'Application count', model: 'application', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'application.stage': { label: 'Pipeline stage', model: 'application', column: 'stage', type: 'string', aggregations: [], groupable: true, filterable: true },
  'application.status': { label: 'Application status', model: 'application', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN'] },
  'application.source': { label: 'Source', model: 'application', column: 'source', type: 'string', aggregations: [], groupable: true, filterable: true },

  'offer.count': { label: 'Offer count', model: 'offer', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'offer.baseSalary': { label: 'Offer base salary', model: 'offer', column: 'baseSalary', type: 'number', aggregations: ['sum', 'average', 'min', 'max'], groupable: false, filterable: true, format: 'currency', restricted: true },
  'offer.status': { label: 'Offer status', model: 'offer', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['PENDING', 'ACCEPTED', 'DECLINED', 'RESCINDED'] },
  'offer.extendedAt': { label: 'Offer extended date', model: 'offer', column: 'extendedAt', type: 'date', aggregations: [], groupable: false, filterable: true },
}));

function withBuiltinDimensions(fields: MetricFieldRegistry): MetricFieldRegistry {
  return Object.fromEntries(
    Object.entries(fields).map(([key, f]) => [key, BUILTIN_DIMENSION_LINKS[key] ? { ...f, dimension: BUILTIN_DIMENSION_LINKS[key] } : f]),
  );
}

/** The field of a dataset that carries a dimension, if any. */
export function dimensionFieldFor(model: MetricModel, dimension: Dimension, fields: MetricFieldRegistry): string | null {
  for (const [key, f] of Object.entries(fields)) if (f.model === model && f.dimension === dimension) return key;
  return null;
}

/** Any field you can break down by can also be counted distinctly ("number of departments"). */
export function withDistinctCount(fields: MetricFieldRegistry): MetricFieldRegistry {
  return Object.fromEntries(
    Object.entries(fields).map(([key, f]) => [
      key,
      f.groupable && !f.aggregations.includes('distinct_count') ? { ...f, aggregations: [...f.aggregations, 'distinct_count'] } : f,
    ]),
  );
}

// ── Custom fields (F3.1) ─────────────────────────────────────────────────────
// Each FieldDefinition becomes "<model>.attr.<key>" in the registry. Values
// live in JSON, which Prisma cannot group or aggregate, so any metric that
// touches one runs through runAttributeMetric below.

const MODELS: CoreModel[] = ['employee', 'pipelineRole', 'application', 'offer'];

export const CORE_MODEL_LABELS: Record<CoreModel, string> = {
  employee: 'Employees',
  pipelineRole: 'Open roles',
  application: 'Applications',
  offer: 'Offers',
};

export function isDatasetModel(model: string): model is `ds_${string}` {
  return /^ds_[a-z][a-z0-9_]{0,39}$/.test(model);
}

/** "Employees", or a custom dataset's name. */
export function modelLabelFor(model: MetricModel, fields: MetricFieldRegistry = METRIC_FIELDS): string {
  if (!isDatasetModel(model)) return CORE_MODEL_LABELS[model as CoreModel];
  return fields[`${model}.count`]?.modelLabel ?? model.slice(3).replace(/_/g, ' ');
}

export function customFieldKey(model: string, key: string): string {
  return `${model}.attr.${key}`;
}

export function calculatedFieldKey(model: string, key: string): string {
  return `${model}.calc.${key}`;
}

/** Whether a field's value is only known once the record is read, so the database cannot filter or group by it. */
function readFromRow(field: MetricField | undefined): boolean {
  return Boolean(field?.attribute || field?.calc || field?.related);
}

export interface FieldDefinitionLike {
  entity: string;
  key: string;
  label: string;
  type: string;
  allowedValues: string[];
  restricted: boolean;
}

export interface DatasetLike {
  key: string;
  name: string;
  timeColumn: string | null;
  grain: string | null;
}

/**
 * Registry entries for an organisation's field definitions and datasets. Pure.
 * A dataset adds "<key>.count" (its rows) and "<key>.attr.<column>" for each
 * column; its time column can be used as a breakdown, by period.
 */
export interface DimensionLinkLike {
  dimension: string;
  fieldKey: string;
}

export interface CalculatedFieldLike {
  entity: string;
  key: string;
  label: string;
  formula: string;
}

const EXPR_TYPES: Record<FieldValueType, ExprType> = { number: 'number', string: 'text', enum: 'text', date: 'date' };

/**
 * Compiles a formula for one kind of record. Fields are found by key or by
 * label, and only among that record's own stored fields: a calculated field
 * cannot read another, so formulas never go round in circles.
 */
export function compileFormula(
  formula: string,
  model: string,
  fields: MetricFieldRegistry,
  maxLength?: number,
): CompiledExpression {
  const usable = Object.entries(fields).filter(([, f]) => f.model === model && !f.calc && (f.column || f.attribute));
  return compileExpression(
    formula,
    (name) => {
      const wanted = name.toLowerCase();
      const byKey = usable.find(([key]) => key === name);
      const found = byKey ? [byKey] : usable.filter(([, f]) => f.label.toLowerCase() === wanted);
      if (found.length > 1) {
        throw new ExpressionError(`More than one field is called "${name}". Use one of: ${found.map(([key]) => `[${key}]`).join(', ')}.`);
      }
      if (!found.length) throw new ExpressionError(`There is no field called "${name}" here.`);
      return { key: found[0]![0], type: EXPR_TYPES[found[0]![1].type] };
    },
    maxLength,
  );
}

/** Turns a compiled formula into a field. It is restricted when anything it reads is. */
export function calculatedMetricField(
  label: string,
  model: MetricModel,
  compiled: CompiledExpression,
  fields: MetricFieldRegistry,
): MetricField {
  const type: FieldValueType = compiled.type === 'number' || compiled.type === 'date' ? compiled.type : 'string';
  const read = compiled.reads.map((key) => fields[key]!);
  const modelLabel = read.find((f) => f.modelLabel)?.modelLabel;
  return {
    ...(modelLabel ? { modelLabel } : {}),
    label,
    model,
    column: null,
    calc: {
      formula: compiled.stored,
      reads: compiled.reads,
      run: (row) => {
        const v = compiled.evaluate((key) => readValue(row, fields[key]!));
        return typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v;
      },
    },
    type,
    aggregations: type === 'number' ? ['sum', 'average', 'min', 'max'] : type === 'string' ? ['distinct_count'] : [],
    groupable: type === 'string',
    filterable: true,
    ...(read.some((f) => f.restricted) ? { restricted: true } : {}),
  };
}

/** Longer than a person may type: stored formulas name fields by their full keys. */
export const STORED_FORMULA_LENGTH = 20_000;

export function fieldsFromDefinitions(
  defs: FieldDefinitionLike[],
  datasets: DatasetLike[] = [],
  links: DimensionLinkLike[] = [],
  calculated: CalculatedFieldLike[] = [],
  datasetLinks: DatasetLinkLike[] = [],
): MetricFieldRegistry {
  const out: MetricFieldRegistry = {};
  const byKey = new Map(datasets.filter((d) => isDatasetModel(d.key)).map((d) => [d.key, d]));
  for (const ds of byKey.values()) {
    out[`${ds.key}.count`] = {
      label: `${ds.name} rows`,
      model: ds.key as MetricModel,
      modelLabel: ds.name,
      column: null,
      type: 'number',
      aggregations: ['count', 'rate'],
      groupable: false,
      filterable: false,
      format: 'number',
    };
  }
  for (const d of defs) {
    const dataset = byKey.get(d.entity);
    if (!dataset && !MODELS.includes(d.entity as CoreModel)) continue;
    const type: FieldValueType = d.type === 'number' || d.type === 'date' || d.type === 'enum' ? d.type : 'string';
    const timeColumn = Boolean(dataset && type === 'date' && dataset.timeColumn === d.key);
    out[customFieldKey(d.entity, d.key)] = {
      ...(dataset ? { modelLabel: dataset.name } : {}),
      ...(timeColumn ? { grain: isDatasetGrain(dataset!.grain) ? dataset!.grain : 'month' } : {}),
      label: d.label,
      model: d.entity as MetricModel,
      column: null,
      attribute: d.key,
      type,
      aggregations:
        type === 'number' ? ['sum', 'average', 'min', 'max'] : type === 'string' || type === 'enum' || timeColumn ? ['distinct_count'] : [],
      groupable: type === 'string' || type === 'enum' || timeColumn,
      filterable: true,
      ...(type === 'enum' && d.allowedValues.length ? { enumValues: d.allowedValues } : {}),
      ...(d.restricted ? { restricted: true } : {}),
    };
  }
  // Shared dimensions (F3.3): one field per dataset and dimension, never on a
  // dataset whose built-in field already carries it.
  for (const link of links) {
    const f = out[link.fieldKey];
    if (!f || !isDimension(link.dimension) || !dimensionAcceptsType(link.dimension, f.type)) continue;
    if (dimensionFieldFor(f.model, link.dimension, { ...METRIC_FIELDS, ...out })) continue;
    out[link.fieldKey] = { ...f, dimension: link.dimension };
  }
  // Formulas last, so they see every stored field. One whose field has since
  // been removed is left out, like the field itself.
  const stored = { ...METRIC_FIELDS, ...out };
  for (const c of calculated) {
    try {
      const compiled = compileFormula(c.formula, c.entity, stored, STORED_FORMULA_LENGTH);
      out[calculatedFieldKey(c.entity, c.key)] = calculatedMetricField(c.label, c.entity as MetricModel, compiled, stored);
    } catch (err) {
      if (!(err instanceof ExpressionError)) throw err;
    }
  }
  return { ...out, ...relatedFields(datasetLinks, { ...METRIC_FIELDS, ...out }) };
}

async function loadCustomFields(organisationId: string): Promise<MetricFieldRegistry> {
  const [defs, datasets, links, calculated, datasetLinks] = await Promise.all([
    prisma.fieldDefinition.findMany({
      where: { organisationId },
      orderBy: [{ entity: 'asc' }, { label: 'asc' }],
    }),
    prisma.dataset.findMany({
      where: { organisationId },
      select: { key: true, name: true, timeColumn: true, grain: true },
      orderBy: { name: 'asc' },
    }),
    prisma.dimensionLink.findMany({
      where: { organisationId },
      select: { dimension: true, fieldKey: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.calculatedField.findMany({
      where: { organisationId, archivedAt: null },
      select: { entity: true, key: true, label: true, formula: true },
      orderBy: { label: 'asc' },
    }),
    prisma.datasetLink.findMany({
      where: { organisationId, archivedAt: null },
      select: { id: true, fromField: true, toField: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return fieldsFromDefinitions(defs, datasets, links, calculated, datasetLinks);
}

/** The fields an organisation's metrics can use: built-ins, custom fields and custom datasets. */
export async function getMetricFields(organisationId: string): Promise<MetricFieldRegistry> {
  return { ...METRIC_FIELDS, ...(await loadCustomFields(organisationId)) };
}

/** Only the custom fields and dataset fields, for screens that list them. */
export async function getCustomMetricFields(organisationId: string): Promise<MetricFieldRegistry> {
  return loadCustomFields(organisationId);
}

/** A core record type, or a dataset that has fields in the registry. */
export function isKnownModel(model: string, fields: MetricFieldRegistry): model is MetricModel {
  return MODELS.includes(model as CoreModel) || (isDatasetModel(model) && Object.values(fields).some((f) => f.model === model));
}

/** The dataset a field key belongs to, even when the key is not in the registry. */
export function modelOfFieldKey(key: string): MetricModel | null {
  const model = key.split('.')[0]!;
  return MODELS.includes(model as CoreModel) || isDatasetModel(model) ? (model as MetricModel) : null;
}

// ── MetricConfig / MetricResult ─────────────────────────────────────────────

export const metricOperatorSchema = z.enum([
  'equals',
  'not_equals',
  'in',
  'not_in',
  'contains',
  'greater_than',
  'less_than',
  'between',
  'is_null',
  'is_not_null',
]);
export type MetricOperator = z.infer<typeof metricOperatorSchema>;

export const metricFilterSchema = z.object({
  field: z.string(),
  operator: metricOperatorSchema,
  value: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]).optional(),
});
export type MetricFilter = z.infer<typeof metricFilterSchema>;

export const metricComparisonSchema = z.object({
  type: z.enum(['previous_period', 'target']),
  target: z.number().optional(),
});

/** The bottom of a ratio (F3.4): its own field, aggregation, filters and, optionally, date field. */
export const metricDenominatorSchema = z.object({
  field: z.string(),
  aggregation: z.enum(SIMPLE_AGGREGATIONS).default('count'),
  filters: z.array(metricFilterSchema).default([]),
  /** When set, the metric's date window applies to the denominator too. */
  dateField: z.string().optional(),
});

export const metricConfigSchema = z.object({
  field: z.string(),
  aggregation: z.enum(['count', 'sum', 'average', 'min', 'max', 'rate', 'distinct_count', 'ratio']),
  /** For a ratio: how the top (`field`, `filters`, `dateField`) is aggregated. Defaults to count. */
  measure: z.enum(SIMPLE_AGGREGATIONS).optional(),
  denominator: metricDenominatorSchema.optional(),
  /** For a ratio: show it × 100 as a percentage. */
  percent: z.boolean().optional(),
  filters: z.array(metricFilterSchema).default([]),
  // Additional filters applied on top of `filters` to compute the numerator
  // when `aggregation === 'rate'`; the denominator is `filters` alone.
  rateFilters: z.array(metricFilterSchema).default([]),
  groupBy: z.string().optional(),
  /** Break down by a shared dimension (F3.3): each dataset groups by its own linked field. */
  dimension: z.enum(DIMENSIONS).optional(),
  /** A second breakdown inside the first (D2.1): the colours of a stacked chart, or the columns of a pivot table. */
  splitBy: z.string().optional(),
  /** A second number of the same dataset, for a scatter chart of the two: one dot per record. */
  compareWith: z.string().optional(),
  /** Groups the breakdown's date field into periods of this size. Needed to break down by a date. */
  dateLevel: z.enum(DATASET_GRAINS).optional(),
  dateField: z.string().optional(),
  dateWindow: z.enum(['last_7', 'last_30', 'last_90', 'last_365', 'this_year', 'all_time', 'custom']).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  comparison: metricComparisonSchema.optional(),
});
export type MetricConfig = z.infer<typeof metricConfigSchema>;

/** The label for records with nothing in the second breakdown's field. */
export const EMPTY_SPLIT_LABEL = 'Not set';

/**
 * The second breakdown: one value per pair of groups. Subtotals are measured
 * over their own records, never added up, so they hold for averages and rates.
 */
export interface MetricSplit {
  /** "time" when the columns are periods, oldest first; otherwise largest first. */
  kind?: 'time';
  /** Each column with its subtotal over every row. */
  columns: Array<{ label: string; value: number }>;
  /** `row` is a breakdown label and `column` a column label. Pairs without records are left out. */
  cells: Array<{
    row: string;
    column: string;
    value: number;
    /** For an average or a rate: how many records it covers, so one large group can be weighed against a small one. */
    n?: number;
  }>;
  /** The measure over every record in the table. */
  total: number | null;
  /** Records with no value in the first breakdown's field, which no row can show. */
  withoutRow?: number;
  /** The cells add up to their subtotals, so they can be stacked. */
  additive?: true;
  /** What clicking a column filters by (see filterKeyFor). */
  filterKey?: string;
}

export interface MetricResult {
  value: number | null;
  formattedValue: string;
  breakdown?: Array<{ label: string; value: number }>;
  /** "time" when the breakdown is by period, oldest first (F3.2). */
  breakdownKind?: 'time';
  /**
   * Set with breakdownKind: the size of each period, and the labels of those
   * not complete: not over yet, or cut short by the metric's dates.
   */
  periods?: { grain: DatasetGrain; incomplete: string[] };
  /** Set when the breakdown's values are parts that add up to a whole, so shares of it mean something. */
  additive?: true;
  /** Set when the total is on the same scale as each breakdown value, as an average or a rate is. */
  sameScale?: true;
  /** Set when an average, minimum, maximum or rate had no records to measure, so its 0 means nothing. */
  noData?: true;
  /** Set when the metric has a second breakdown. Its rows are the breakdown's. */
  split?: MetricSplit;
  /** The charts of single values this metric can be drawn as, for this reader. */
  canSpread?: SpreadKind[];
  /** How the single values are spread, when the chart asked for it. */
  spread?: Spread;
  /** What clicking a breakdown value filters by: "department" or a field key (see filterKeyFor). */
  filterKey?: string;
  /** The unit of `value` and of each breakdown value. */
  valueFormat?: 'number' | 'currency' | 'percent';
  comparison?: {
    type: 'previous_period' | 'target';
    previousValue: number;
    changePercent: number;
    direction: 'up' | 'down' | 'flat';
  };
  /** How the dashboard's filters were handled, when they were not simply applied. */
  filterNotes?: FilterNote[];
  error?: string;
}

/** A short badge for a card, with a sentence that explains it. */
export interface FilterNote {
  badge: string;
  detail: string;
}

function errorResult(message: string): MetricResult {
  return { value: null, formattedValue: '—', error: message };
}

// ── Formatting ───────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function valueFormatOf(field: MetricField, aggregation: Aggregation): NonNullable<MetricResult['valueFormat']> {
  if (aggregation === 'rate') return 'percent';
  // A count of salaries is a number of people, not an amount of money.
  if (aggregation === 'count' || aggregation === 'distinct_count') return 'number';
  return field.format === 'currency' || field.format === 'percent' ? field.format : 'number';
}

function formatValue(field: MetricField, value: number, aggregation: Aggregation): string {
  if (aggregation === 'rate') return `${round2(value)}%`;

  switch (field.format) {
    case 'currency':
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(value);
    case 'percent':
      return `${round2(value)}%`;
    default:
      return Number.isInteger(value) ? value.toLocaleString() : round2(value).toLocaleString();
  }
}

// ── Where-clause building ───────────────────────────────────────────────────

function operatorClause(operator: MetricOperator, value: unknown, type: FieldValueType): unknown {
  const coerce = (v: unknown): unknown => (type === 'date' && typeof v === 'string' ? new Date(v) : v);

  switch (operator) {
    case 'equals':
      return { equals: coerce(value) };
    case 'not_equals':
      return { not: coerce(value) };
    case 'in':
      return { in: Array.isArray(value) ? value.map(coerce) : value };
    case 'not_in':
      return { notIn: Array.isArray(value) ? value.map(coerce) : value };
    case 'contains':
      return { contains: value, mode: 'insensitive' };
    case 'greater_than':
      return { gt: coerce(value) };
    case 'less_than':
      return { lt: coerce(value) };
    case 'between': {
      const [from, to] = value as [unknown, unknown];
      return { gte: coerce(from), lte: coerce(to) };
    }
    case 'is_null':
      return null;
    case 'is_not_null':
      return { not: null };
  }
}

export function validateFilterValue(filter: MetricFilter, field: MetricField): string | null {
  if (filter.operator === 'between' && !(Array.isArray(filter.value) && filter.value.length === 2)) {
    return `Operator "between" requires two values for field: ${filter.field}`;
  }
  if (filter.operator === 'contains' && field.type !== 'string') {
    return `Operator "contains" is only supported for text fields: ${filter.field}`;
  }
  // Built-in lists are database enums, which refuse any other value. An organisation's own lists are text.
  const allowed = METRIC_FIELDS[filter.field]?.enumValues;
  if (allowed && ['equals', 'not_equals', 'in', 'not_in'].includes(filter.operator)) {
    const wrong = [filter.value].flat().find((v) => !allowed.includes(String(v)));
    if (wrong !== undefined) return `${field.label} has no value "${wrong}". Use one of: ${allowed.join(', ')}.`;
  }
  return null;
}

function applyFilters(
  where: Record<string, unknown>,
  filters: MetricConfig['filters'],
  fields: MetricFieldRegistry = METRIC_FIELDS,
): void {
  for (const filter of filters) {
    const field = fields[filter.field];
    if (!field?.column) continue;
    where[field.column] = operatorClause(filter.operator, filter.value, field.type);
  }
}

const DATE_WINDOW_DAYS: Record<string, number> = {
  last_7: 7,
  last_30: 30,
  last_90: 90,
  last_365: 365,
};

function startOfThisYear(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), 0, 1);
}

/** Resolves a config's date window to a concrete [start, end] range, or null for 'all_time'/unspecified/invalid. */
function getPeriodRange(config: MetricConfig): { start: Date; end: Date } | null {
  if (config.dateWindow === 'custom') {
    if (!config.dateFrom || !config.dateTo) return null;
    const start = new Date(config.dateFrom);
    const end = new Date(config.dateTo);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
    return { start, end };
  }
  if (config.dateWindow === 'this_year') {
    return { start: startOfThisYear(), end: new Date() };
  }
  const days = config.dateWindow ? DATE_WINDOW_DAYS[config.dateWindow] : undefined;
  if (!days) return null;
  const start = new Date();
  start.setDate(start.getDate() - days);
  return { start, end: new Date() };
}

function applyDateWindow(
  where: Record<string, unknown>,
  config: MetricConfig,
  fields: MetricFieldRegistry = METRIC_FIELDS,
): void {
  if (!config.dateField) return;
  const dateField = fields[config.dateField];
  if (!dateField?.column) return;

  const range = getPeriodRange(config);
  if (!range) return;

  const existing = (where[dateField.column] as Record<string, unknown> | undefined) ?? {};
  where[dateField.column] = { ...existing, gte: range.start, lte: range.end };
}





// ── Query execution ──────────────────────────────────────────────────────────

/** Rows of a dataset that belong to the organisation. */
export function scopeWhere(organisationId: string, model: MetricModel): Record<string, unknown> {
  if (isDatasetModel(model)) return { organisationId, dataset: { organisationId, key: model } };
  return model === 'application' ? { pipelineRole: { organisationId } } : { organisationId };
}

function buildWhere(
  scope: Record<string, unknown>,
  config: MetricConfig,
  fields: MetricFieldRegistry,
): Record<string, unknown> {
  const where = { ...scope };
  applyFilters(where, config.filters, fields);
  applyDateWindow(where, config, fields);
  return where;
}

function aggKeyFor(aggregation: Aggregation): '_count' | '_sum' | '_avg' | '_min' | '_max' {
  switch (aggregation) {
    case 'count':
    case 'rate':
    case 'distinct_count':
    case 'ratio':
      return '_count';
    case 'sum':
      return '_sum';
    case 'average':
      return '_avg';
    case 'min':
      return '_min';
    case 'max':
      return '_max';
  }
}

function extractAggValue(
  row: Record<string, any>,
  aggregation: Aggregation,
  column: string | null,
): number {
  if (aggregation === 'count' || aggregation === 'rate') {
    return Number(row._count?.id ?? row._count ?? 0);
  }
  const raw = row[aggKeyFor(aggregation)]?.[column as string];
  if (raw === null || raw === undefined) return 0;
  if (typeof raw === 'object' && typeof raw.toNumber === 'function') return raw.toNumber();
  return Number(raw);
}

// Prisma's per-model delegates are each strongly (and differently) typed, but
// `count`/`aggregate`/`groupBy` are shaped identically across the 4 models we
// support. The registry above is the real type safety net here — `delegate`
// is intentionally untyped so one function can serve all 4 models.

async function computeScalarValue(
  delegate: any,
  field: MetricField,
  config: MetricConfig,
  where: Record<string, unknown>,
  fields: MetricFieldRegistry,
): Promise<number> {
  const { aggregation } = config;
  const column = field.column;

  if (aggregation === 'rate') {
    const numeratorWhere = { ...where };
    applyFilters(numeratorWhere, config.rateFilters, fields);
    const [numerator, denominator]: [number, number] = await Promise.all([
      delegate.count({ where: numeratorWhere }),
      delegate.count({ where }),
    ]);
    return denominator > 0 ? round2((numerator / denominator) * 100) : 0;
  }

  if (aggregation === 'count') {
    return delegate.count({ where });
  }

  if (aggregation === 'distinct_count') {
    // Empty values are not a value of their own. Dropped here, not in the
    // query, because Prisma refuses `not: null` on required columns.
    const groups: Array<Record<string, unknown>> = await delegate.groupBy({ by: [column], where });
    return groups.filter((g) => g[column as string] != null).length;
  }

  const result = await delegate.aggregate({ where, [aggKeyFor(aggregation)]: { [column as string]: true } });
  return extractAggValue(result, aggregation, column);
}

/** Measures that mean nothing without records. A count or a sum of none really is 0. */
const NEEDS_RECORDS: readonly Aggregation[] = ['average', 'min', 'max', 'rate'];

async function hasNoData(delegate: any, config: MetricConfig, column: string | null, where: Record<string, unknown>): Promise<boolean> {
  if (config.aggregation === 'rate') return (await delegate.count({ where })) === 0;
  const counted = await delegate.aggregate({ where, _count: { [column as string]: true } });
  return counted?._count?.[column as string] === 0;
}

async function computeComparison(
  delegate: any,
  field: MetricField,
  config: MetricConfig,
  where: Record<string, unknown>,
  value: number,
  fields: MetricFieldRegistry,
): Promise<MetricResult['comparison']> {
  const { comparison } = config;
  if (!comparison) return undefined;

  let previousValue: number;

  if (comparison.type === 'target') {
    previousValue = comparison.target ?? 0;
  } else {
    const dateField = config.dateField ? fields[config.dateField] : undefined;
    const range = config.dateField ? getPeriodRange(config) : null;
    if (!dateField?.column || !range) return undefined;

    const durationMs = range.end.getTime() - range.start.getTime();
    const previousWhere = {
      ...where,
      [dateField.column]: { gte: new Date(range.start.getTime() - durationMs), lt: range.start },
    };
    previousValue = await computeScalarValue(delegate, field, config, previousWhere, fields);
  }

  const changePercent =
    previousValue === 0 ? (value === 0 ? 0 : 100) : round2(((value - previousValue) / previousValue) * 100);

  return {
    type: comparison.type,
    previousValue,
    changePercent,
    direction: changePercent > 0 ? 'up' : changePercent < 0 ? 'down' : 'flat',
  };
}

async function runMetricQuery(
  delegate: any,
  field: MetricField,
  config: MetricConfig,
  where: Record<string, unknown>,
  fields: MetricFieldRegistry,
): Promise<MetricResult> {
  const { aggregation, groupBy } = config;
  const column = field.column;

  let breakdown: Array<{ label: string; value: number }> | undefined;
  if (groupBy) {
    const groupField = fields[groupBy]!;
    const groupColumn = groupField.column as string;

    if (aggregation === 'rate') {
      const numeratorWhere = { ...where };
      applyFilters(numeratorWhere, config.rateFilters, fields);

      const [denomRows, numRows]: [Array<Record<string, any>>, Array<Record<string, any>>] = await Promise.all([
        delegate.groupBy({ by: [groupColumn], where, _count: { id: true } }),
        delegate.groupBy({ by: [groupColumn], where: numeratorWhere, _count: { id: true } }),
      ]);

      const numByGroup = new Map(numRows.map((r) => [String(r[groupColumn]), Number(r._count?.id ?? 0)]));

      breakdown = denomRows
        .filter((r) => r[groupColumn] !== null && r[groupColumn] !== undefined)
        .map((r) => {
          const label = String(r[groupColumn]);
          const denom = Number(r._count?.id ?? 0);
          const num = numByGroup.get(label) ?? 0;
          return { label, value: denom > 0 ? round2((num / denom) * 100) : 0 };
        })
        .sort((a, b) => b.value - a.value);
    } else if (aggregation === 'distinct_count') {
      const rows: Array<Record<string, any>> = await delegate.groupBy({
        by: [groupColumn, column as string],
        where,
      });
      const counts = new Map<string, number>();
      for (const r of rows) {
        if (r[groupColumn] == null || r[column as string] == null) continue;
        const label = String(r[groupColumn]);
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      breakdown = [...counts.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    } else {
      const aggArg =
        aggregation === 'count'
          ? { _count: { id: true } }
          : { [aggKeyFor(aggregation)]: { [column as string]: true } };
      const orderBy =
        aggregation === 'count'
          ? { _count: { id: 'desc' as const } }
          : { [aggKeyFor(aggregation)]: { [column as string]: 'desc' as const } };

      const rows: Array<Record<string, any>> = await delegate.groupBy({
        by: [groupColumn],
        where,
        ...aggArg,
        orderBy,
      });

      breakdown = rows
        .filter((r) => r[groupColumn] !== null && r[groupColumn] !== undefined)
        .map((r) => ({ label: String(r[groupColumn]), value: extractAggValue(r, aggregation, column) }));
    }
  }

  const value = await computeScalarValue(delegate, field, config, where, fields);
  const formattedValue = formatValue(field, value, aggregation);
  const comparison = await computeComparison(delegate, field, config, where, value, fields);
  const noData = value === 0 && NEEDS_RECORDS.includes(aggregation) && (await hasNoData(delegate, config, column, where));

  return {
    value,
    formattedValue,
    valueFormat: valueFormatOf(field, aggregation),
    ...(noData ? { noData: true as const } : {}),
    ...(breakdown ? { breakdown } : {}),
    ...(comparison ? { comparison } : {}),
  };
}

// ── executeMetric ────────────────────────────────────────────────────────────

export type MetricValidation =
  | { ok: true; config: MetricConfig; field: MetricField }
  | { ok: false; error: string };

/**
 * Parses a raw config and checks it against the field registry. Every field,
 * filter, groupBy and date field must resolve to the registry and the same
 * model. This is the only gate between a stored or AI-proposed config and a
 * Prisma query.
 */
export function validateMetricConfig(
  rawConfig: unknown,
  fields: MetricFieldRegistry = METRIC_FIELDS,
): MetricValidation {
  const errorResult = (error: string): MetricValidation => ({ ok: false, error });
  const parsed = metricConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    return errorResult(parsed.error.issues[0]?.message ?? 'Invalid metric configuration.');
  }
  const config = parsed.data;

  const field = fields[config.field];
  if (!field) return errorResult(`Unknown field: ${config.field}`);

  if (config.aggregation === 'ratio') {
    const ratioError = validateRatio(config, field, fields);
    if (ratioError) return errorResult(ratioError);
  } else {
    if (!field.aggregations.includes(config.aggregation)) {
      return errorResult(`Aggregation "${config.aggregation}" is not supported for "${config.field}".`);
    }
    // Ratio-only settings mean nothing here.
    delete config.measure;
    delete config.denominator;
    delete config.percent;
  }

  for (const filter of config.filters) {
    const filterField = fields[filter.field];
    if (!filterField || !filterField.filterable || filterField.model !== field.model) {
      return errorResult(`Invalid filter field: ${filter.field}`);
    }
    const filterError = validateFilterValue(filter, filterField);
    if (filterError) return errorResult(filterError);
  }

  if (config.aggregation === 'rate') {
    for (const filter of config.rateFilters) {
      const filterField = fields[filter.field];
      if (!filterField || !filterField.filterable || filterField.model !== field.model) {
        return errorResult(`Invalid rate filter field: ${filter.field}`);
      }
      const filterError = validateFilterValue(filter, filterField);
      if (filterError) return errorResult(filterError);
    }
  }

  if (config.groupBy) {
    const groupField = fields[config.groupBy];
    if (!groupField || !canGroupBy(groupField, config) || groupField.model !== field.model) {
      return errorResult(`Invalid groupBy field: ${config.groupBy}`);
    }
  }

  if (config.compareWith) {
    const other = fields[config.compareWith];
    if (!measuresValues(config.aggregation) || !other || other.model !== field.model || !other.aggregations.includes('average') || config.compareWith === config.field) {
      return errorResult(`Invalid compareWith field: ${config.compareWith}. It needs a different number field of the same dataset.`);
    }
  }

  if (config.dimension) {
    if (config.groupBy) return errorResult('Break down by a field or by a shared dimension, not both.');
    const models = [field.model, ...(config.aggregation === 'ratio' ? [fields[config.denominator!.field]!.model] : [])];
    for (const m of models) {
      if (!dimensionFieldFor(m, config.dimension, fields)) {
        return errorResult(`${modelLabelFor(m, fields)} has no field linked to the shared dimension "${config.dimension}".`);
      }
    }
  }

  if (config.splitBy) {
    const splitField = fields[config.splitBy];
    const rowKey = config.groupBy ?? (config.dimension ? dimensionFieldFor(field.model, config.dimension, fields) : null);
    if (!rowKey) return errorResult('A second breakdown needs a first one: set groupBy or dimension.');
    if (!splitField || !canGroupBy(splitField, config) || splitField.model !== field.model) {
      return errorResult(`Invalid splitBy field: ${config.splitBy}`);
    }
    if (rowKey === config.splitBy) return errorResult('The second breakdown must use a different field from the first.');
    if (splitField.type === 'date' && fields[rowKey]!.type === 'date') {
      return errorResult('Only one of the two breakdowns can be by date.');
    }
    if (config.aggregation === 'ratio' && fields[config.denominator!.field]!.model !== field.model) {
      return errorResult('A ratio across two datasets can have only one breakdown.');
    }
  }
  // Without a date to group, a date level means nothing.
  if (config.dateLevel && ![config.groupBy, config.splitBy].some((k) => k && fields[k]!.type === 'date')) delete config.dateLevel;

  if (config.dateField && field.headcount) {
    return errorResult('Headcount is counted as of today, so it takes no date field.');
  }
  if (config.denominator?.dateField && fields[config.denominator.field]?.headcount) {
    return errorResult('Headcount takes no date field: as a divisor it is averaged over the period.');
  }
  if (config.dateField) {
    const dateField = fields[config.dateField];
    if (!dateField || dateField.type !== 'date' || dateField.model !== field.model) {
      return errorResult(`Invalid date field: ${config.dateField}`);
    }
    if (config.dateWindow === 'custom' && !getPeriodRange(config)) {
      return errorResult('dateWindow "custom" requires valid dateFrom and dateTo values.');
    }
  }

  if (config.comparison) {
    if (config.comparison.type === 'target' && config.comparison.target === undefined) {
      return errorResult('Comparison type "target" requires a target value.');
    }
    if (config.comparison.type === 'previous_period') {
      if (!config.dateField && !config.denominator?.dateField) {
        return errorResult('Comparison type "previous_period" requires a dateField.');
      }
      if (!getPeriodRange(config)) {
        return errorResult('Comparison type "previous_period" requires a dateWindow or a valid custom date range.');
      }
    }
  }

  return { ok: true, config, field };
}

/** Text and lists can be grouped as they are; a date needs a level, or a dataset's own period. */
function canGroupBy(field: MetricField, config: MetricConfig): boolean {
  return field.groupable || (field.type === 'date' && Boolean(config.dateLevel));
}

function validateRatio(config: MetricConfig, field: MetricField, fields: MetricFieldRegistry): string | null {
  const measure = config.measure ?? 'count';
  if (!field.aggregations.includes(measure)) return `Aggregation "${measure}" is not supported for "${config.field}".`;
  const d = config.denominator;
  if (!d) return 'A ratio needs a denominator.';
  const dField = fields[d.field];
  if (!dField) return `Unknown denominator field: ${d.field}`;
  if (!dField.aggregations.includes(d.aggregation)) {
    return `Aggregation "${d.aggregation}" is not supported for "${d.field}".`;
  }
  for (const filter of d.filters) {
    const filterField = fields[filter.field];
    if (!filterField || !filterField.filterable || filterField.model !== dField.model) {
      return `Invalid denominator filter field: ${filter.field}`;
    }
    const filterError = validateFilterValue(filter, filterField);
    if (filterError) return filterError;
  }
  if (d.dateField) {
    const dateField = fields[d.dateField];
    if (!dateField || dateField.type !== 'date' || dateField.model !== dField.model) {
      return `Invalid denominator date field: ${d.dateField}`;
    }
  }
  if (config.groupBy && dField.model !== field.model) {
    return 'A ratio across two datasets can only be broken down by a shared dimension.';
  }
  return null;
}

/** Resolves a config's date window to concrete dates, or null when it has none. */
export function resolveMetricWindow(config: MetricConfig): { start: Date; end: Date } | null {
  return config.dateField || config.denominator?.dateField ? getPeriodRange(config) : null;
}

export function delegateFor(model: MetricModel): any {
  if (isDatasetModel(model)) return prisma.datasetRow;
  switch (model) {
    case 'employee':
      return prisma.employee;
    case 'pipelineRole':
      return prisma.pipelineRole;
    case 'application':
      return prisma.application;
    case 'offer':
      return prisma.offer;
  }
}

/** Field keys a config reads, in every role. */
export function fieldsUsedBy(config: MetricConfig): string[] {
  return [
    config.field,
    ...config.filters.map((f) => f.field),
    ...(config.aggregation === 'rate' ? config.rateFilters.map((f) => f.field) : []),
    ...(config.groupBy ? [config.groupBy] : []),
    ...(config.splitBy ? [config.splitBy] : []),
    ...(config.compareWith ? [config.compareWith] : []),
    ...(config.dateField ? [config.dateField] : []),
    ...(config.aggregation === 'ratio' && config.denominator
      ? [
          config.denominator.field,
          ...config.denominator.filters.map((f) => f.field),
          ...(config.denominator.dateField ? [config.denominator.dateField] : []),
        ]
      : []),
  ];
}

// ── Restricted fields (F3.6) ────────────────────────────────────────────────
// A restricted field (salary, or a custom field an Owner or Admin marks) is
// visible only to Owners and Admins. The engine refuses a config that reads
// one unless the caller has full access; the AI never gets full access.

export interface MetricAccess {
  /** Whether restricted fields may be read. */
  restricted: boolean;
}

/** Owners and Admins. */
export const FULL_ACCESS: MetricAccess = { restricted: true };
/** Members, the AI and anything sent to the whole organisation. The default. */
export const MEMBER_ACCESS: MetricAccess = { restricted: false };

export function accessForRole(role: string | null | undefined): MetricAccess {
  return role === 'OWNER' || role === 'ADMIN' ? FULL_ACCESS : MEMBER_ACCESS;
}

export const PAY_SPREAD_ERROR = 'This chart shows how pay is spread. Only Owners and Admins can see it.';

export const RESTRICTED_FIELD_ERROR = 'This metric uses a restricted field. Only Owners and Admins can see it.';

/** The registry without the fields the caller may not read. Pure. */
export function visibleFields(fields: MetricFieldRegistry, access: MetricAccess): MetricFieldRegistry {
  if (access.restricted) return fields;
  return Object.fromEntries(Object.entries(fields).filter(([, f]) => !f.restricted));
}

/** Restricted fields a validated config reads, including those behind a shared dimension. Pure. */
export function restrictedFieldsUsed(config: MetricConfig, fields: MetricFieldRegistry): string[] {
  const keys = new Set(fieldsUsedBy(config));
  if (config.dimension) {
    const models = [fields[config.field]?.model, config.denominator ? fields[config.denominator.field]?.model : undefined];
    for (const m of models) {
      const key = m ? dimensionFieldFor(m, config.dimension, fields) : null;
      if (key) keys.add(key);
    }
  }
  return [...keys].filter((k) => fields[k]?.restricted);
}

/**
 * Runs a metric for one organisation. Pass `fields` when the caller already
 * loaded the organisation's registry; otherwise it is loaded here only when
 * the config names a custom field. Restricted fields need `access` FULL_ACCESS.
 * `dashboard` applies a dashboard's dates and filters on top of the card's own filters.
 */
export async function executeMetric(
  organisationId: string,
  rawConfig: unknown,
  fields?: MetricFieldRegistry,
  access: MetricAccess = MEMBER_ACCESS,
  dashboard?: DashboardFilters,
  /** The spread the card's chart needs, if it draws one. */
  spread?: SpreadKind,
): Promise<MetricResult> {
  let registry = fields;
  if (!registry) {
    const parsed = metricConfigSchema.safeParse(rawConfig);
    const needsCustom =
      parsed.success &&
      (Boolean(parsed.data.dimension) || fieldsUsedBy(parsed.data).some(isCustomFieldKey) ||
        Boolean(dashboard?.filters?.some((f) => isCustomFieldKey(f.field))));
    registry = needsCustom ? await getMetricFields(organisationId) : METRIC_FIELDS;
  }
  const checked = validateMetricConfig(rawConfig, registry);
  if (!checked.ok) return errorResult(checked.error);
  if (!access.restricted && restrictedFieldsUsed(checked.config, registry).length) return errorResult(RESTRICTED_FIELD_ERROR);
  const canSpread = spreadsFor(checked.config, registry, access);
  // A chart the metric cannot be drawn as falls back to another; pay is refused outright.
  if (spread && measuresValues(checked.config.aggregation) && !canSpread.includes(spread) && spreadsFor(checked.config, registry, FULL_ACCESS).includes(spread)) {
    return errorResult(PAY_SPREAD_ERROR);
  }
  const canonical = checked.config.dimension ? await loadCanonicaliser(organisationId, checked.config.dimension) : undefined;
  const applied = applyDashboardFilters(checked.config, registry, dashboard, access);
  const filters = await loadFilterScope(organisationId, applied.departments, applied.filters ?? [], registry);
  const result =
    applied.config.aggregation === 'ratio'
      ? await runRatio(organisationId, applied.config, registry, canonical, filters)
      : await runSimple(organisationId, applied.config, checked.field, registry, canonical, filters, undefined, spread && canSpread.includes(spread) ? spread : undefined);
  if (canSpread.length && !result.error) result.canSpread = canSpread;
  if (result.breakdown && result.breakdownKind !== 'time') {
    const { groupBy, dimension } = applied.config;
    const key = groupBy ?? (dimension ? dimensionFieldFor(checked.field.model, dimension, registry) : null);
    const filterKey = key ? filterKeyFor(key, registry) : null;
    if (filterKey) result.filterKey = filterKey;
  }
  if (result.breakdown) {
    const { aggregation } = applied.config;
    if (aggregation === 'count' || aggregation === 'sum') {
      if (result.breakdown.every((b) => b.value >= 0)) result.additive = true;
    } else if (aggregation !== 'distinct_count') result.sameScale = true;
  }
  if (result.split) {
    const { aggregation, splitBy } = applied.config;
    const filterKey = filterKeyFor(splitBy!, registry);
    if (filterKey) result.split.filterKey = filterKey;
    if ((aggregation === 'count' || aggregation === 'sum') && result.split.cells.every((c) => c.value >= 0)) result.split.additive = true;
  }
  return applied.notes.length ? { ...result, filterNotes: applied.notes } : result;
}

// ── Dashboard filters ────────────────────────────────────────────────────────
// A card follows the dashboard's dates, departments and field filters like a built-in one.
// The dates replace the card's own window, on the date field it already uses.
// The department goes by each dataset's department. A filter a card cannot
// follow is reported, never dropped in silence.

export interface DashboardFilters {
  /** Both dates or neither; inclusive. */
  from?: Date;
  to?: Date;
  departments?: readonly string[];
  /** Filters on other fields, all of which must hold. */
  filters?: readonly FieldFilter[];
}

const WINDOW_NAMES: Partial<Record<NonNullable<MetricConfig['dateWindow']>, string>> = {
  last_7: 'the last 7 days',
  last_30: 'the last 30 days',
  last_90: 'the last 90 days',
  last_365: 'the last 12 months',
  this_year: 'this year',
  custom: 'a fixed date range',
};

/** The models a config reads: one, or two for a ratio across datasets. */
function modelsOf(config: MetricConfig, fields: MetricFieldRegistry): MetricModel[] {
  const keys = [config.field, ...(config.aggregation === 'ratio' && config.denominator ? [config.denominator.field] : [])];
  return [...new Set(keys.map((k) => fields[k]!.model))];
}

/** Fits a validated config to the dashboard's filters. Pure. */
export function applyDashboardFilters(
  config: MetricConfig,
  fields: MetricFieldRegistry,
  dashboard: DashboardFilters | undefined,
  access: MetricAccess = MEMBER_ACCESS,
): { config: MetricConfig; departments?: readonly string[]; filters?: FieldFilter[]; notes: FilterNote[] } {
  const notes: FilterNote[] = [];
  let next = config;
  let departments: readonly string[] | undefined;

  if (dashboard?.from && dashboard.to) {
    if (config.dateField || config.denominator?.dateField) {
      next = { ...config, dateWindow: 'custom', dateFrom: dashboard.from.toISOString(), dateTo: dashboard.to.toISOString() };
      const own = config.dateWindow ? WINDOW_NAMES[config.dateWindow] : undefined;
      if (own) notes.push({ badge: 'Dashboard dates', detail: `Shows the dashboard's dates instead of the card's own period (${own}).` });
    } else {
      notes.push({ badge: 'Dates not applied', detail: fields[config.field]?.headcount ? 'The dashboard dates do not apply: headcount is always as of today.' : 'The dashboard dates do not apply: this card has no date field.' });
    }
  }

  if (dashboard?.departments?.length) {
    // All or nothing: filtering one side of a ratio would give a misleading number.
    const missing = modelsOf(config, fields).filter((m) => {
      if (!isDatasetModel(m)) return false;
      const key = dimensionFieldFor(m, 'department', fields);
      return !key || (!access.restricted && Boolean(fields[key]!.restricted));
    });
    if (missing.length) {
      notes.push({
        badge: 'Department not applied',
        detail: `The department filter does not apply: ${missing.map((m) => modelLabelFor(m, fields)).join(' and ')} has no field linked to Department.`,
      });
    } else {
      departments = dashboard.departments;
    }
  }

  const fitted = fitFieldFilters(modelsOf(config, fields), dashboard?.filters, fields, access);
  notes.push(...fitted.notes);
  return { config: next, departments, filters: fitted.filters.length ? fitted.filters : undefined, notes };
}

/** Employees who have started and not left on a date. The same rule as the built-in headcount. */
export function employedOn(date: Date): Array<Record<string, unknown>> {
  return [{ startDate: { lte: date } }, { OR: [{ endDate: null }, { endDate: { gt: date } }] }];
}

// ── Shared dimensions (F3.3) ─────────────────────────────────────────────────
// A breakdown by dimension groups each dataset by its own linked field, then
// matches values across datasets: by their normalised form ("Kiambu  Rd." is
// "kiambu rd") and through the organisation's alias table ("Kiambu Rd" is
// "Kiambu Road").

/** Maps a value to the spelling it is matched and shown under. Pure. */
export function canonicaliserFrom(aliases: Array<{ aliasKey: string; canonical: string }>): (value: string) => string {
  const byKey = new Map(aliases.map((a) => [a.aliasKey, a.canonical]));
  return (value) => byKey.get(dimensionValueKey(value)) ?? value.trim();
}

async function loadCanonicaliser(organisationId: string, dimension: Dimension): Promise<(value: string) => string> {
  const aliases = await prisma.dimensionAlias.findMany({
    where: { organisationId, dimension },
    select: { aliasKey: true, canonical: true },
  });
  return canonicaliserFrom(aliases);
}

function runSimple(
  organisationId: string,
  config: MetricConfig,
  field: MetricField,
  fields: MetricFieldRegistry,
  canonical: (value: string) => string = (v) => v.trim(),
  filters?: FilterScope,
  /** For headcount: the date to count on. */
  asOf: Date = new Date(),
  spread?: SpreadKind,
): Promise<MetricResult> {
  const delegate = delegateFor(field.model);
  // Kept under AND, so a card's own filter on the same field still holds.
  const extra = [
    ...(filters && !isDatasetModel(field.model) ? filters.clauses(field.model) : []),
    ...(field.headcount ? employedOn(asOf) : []),
  ];
  const scope = { ...scopeWhere(organisationId, field.model), ...(extra.length ? { AND: extra } : {}) };
  const keepRow = filters?.keepRow(field.model);
  if (config.dimension) {
    // Grouped in memory, so differently spelled values fall into one group.
    const dimension = config.dimension;
    const groupBy = dimensionFieldFor(field.model, dimension, fields)!;
    return runAttributeMetric(delegate, field, { ...config, dimension: undefined, groupBy }, scope, fields, {
      organisationId,
      keepRow,
      spread,
      shared: { canonical, ...(dimension === 'month' ? { grain: 'month' as const } : {}) },
    });
  }
  // Dataset rows keep every value in JSON, so they always take the in-memory path.
  // So do periods and second breakdowns, whose subtotals need the records themselves.
  if (spread || isDatasetModel(field.model) || config.splitBy || config.dateLevel || fieldsUsedBy(config).some((k) => readFromRow(fields[k]))) {
    return runAttributeMetric(delegate, field, config, scope, fields, { organisationId, keepRow, spread });
  }
  return runMetricQuery(delegate, field, config, buildWhere(scope, config, fields), fields);
}

// ── Ratios (F3.4) ────────────────────────────────────────────────────────────
// A ratio runs its top and bottom as two ordinary metrics, each checked
// against the registry and scoped to the organisation, then divides.
// "Rate over a period" is a ratio whose top has a date window and whose
// bottom does not, e.g. leavers in the last year ÷ active headcount × 100.

/** The top and bottom of a ratio as ordinary metric configs. */
export function ratioParts(config: MetricConfig): { numerator: MetricConfig; denominator: MetricConfig } {
  const d = config.denominator!;
  const window = { dateWindow: config.dateWindow, dateFrom: config.dateFrom, dateTo: config.dateTo };
  const numerator: MetricConfig = {
    field: config.field,
    aggregation: config.measure ?? 'count',
    filters: config.filters,
    rateFilters: [],
    ...(config.groupBy ? { groupBy: config.groupBy } : {}),
    ...(config.dimension ? { dimension: config.dimension } : {}),
    ...(config.splitBy ? { splitBy: config.splitBy } : {}),
    ...(config.dateLevel ? { dateLevel: config.dateLevel } : {}),
    ...(config.dateField ? { dateField: config.dateField, ...window } : {}),
  };
  const denominator: MetricConfig = {
    field: d.field,
    aggregation: d.aggregation,
    filters: d.filters,
    rateFilters: [],
    ...(config.groupBy ? { groupBy: config.groupBy } : {}),
    ...(config.dimension ? { dimension: config.dimension } : {}),
    ...(config.splitBy ? { splitBy: config.splitBy } : {}),
    ...(config.dateLevel ? { dateLevel: config.dateLevel } : {}),
    ...(d.dateField ? { dateField: d.dateField, ...window } : {}),
  };
  return { numerator, denominator };
}

/** The average of two results, value by value. A group missing from one counts as zero there. */
function averageOf(a: MetricResult, b: MetricResult, match: (label: string) => string): MetricResult {
  const groups = new Map<string, { label: string; value: number }>();
  for (const point of [...(b.breakdown ?? []), ...(a.breakdown ?? [])]) {
    const key = match(point.label);
    const group = groups.get(key);
    if (group) group.value += point.value / 2;
    else groups.set(key, { label: point.label, value: point.value / 2 });
  }
  return {
    ...b,
    value: ((a.value ?? 0) + (b.value ?? 0)) / 2,
    ...(b.breakdown ? { breakdown: [...groups.values()] } : {}),
    ...(a.split && b.split
      ? {
          split: {
            ...b.split,
            columns: averageBy(a.split.columns, b.split.columns, (c) => c.label),
            cells: averageBy(a.split.cells, b.split.cells, cellKey),
            total: ((a.split.total ?? 0) + (b.split.total ?? 0)) / 2,
          },
        }
      : {}),
  };
}

const cellKey = (c: { row: string; column: string }): string => JSON.stringify([c.row, c.column]);

function averageBy<T extends { value: number }>(a: T[], b: T[], keyOf: (item: T) => string): T[] {
  const out = new Map<string, T>();
  for (const item of [...b, ...a]) {
    const seen = out.get(keyOf(item));
    if (seen) seen.value += item.value / 2;
    else out.set(keyOf(item), { ...item, value: item.value / 2 });
  }
  return [...out.values()];
}

async function runRatio(
  organisationId: string,
  config: MetricConfig,
  fields: MetricFieldRegistry,
  canonical?: (value: string) => string,
  filters?: FilterScope,
): Promise<MetricResult> {
  const parts = ratioParts(config);
  const run = (part: MetricConfig, asOf?: Date): Promise<MetricResult> => {
    const checked = validateMetricConfig(part, fields);
    return checked.ok
      ? runSimple(organisationId, checked.config, checked.field, fields, canonical, filters, asOf)
      : Promise.resolve(errorResult(checked.error));
  };
  // Over a period, a headcount divisor is the average of the headcount at its start and its end.
  const period = fields[config.denominator!.field]?.headcount ? resolveMetricWindow(config) : null;
  const divisor = async (): Promise<MetricResult> => {
    if (!period) return run(parts.denominator);
    const [start, end] = await Promise.all([run(parts.denominator, period.start), run(parts.denominator, period.end)]);
    return start.error ? start : end.error ? end : averageOf(start, end, config.dimension ? dimensionValueKey : (label) => label);
  };
  const [num, den] = await Promise.all([run(parts.numerator), divisor()]);
  if (num.error) return num;
  if (den.error) return den;

  const scale = config.percent ? 100 : 1;
  const divide = (n: number | null, d: number | null): number | null =>
    n === null || d === null || d === 0 ? null : round2((n / d) * scale);
  const format = (v: number | null): string =>
    v === null ? '—' : config.percent ? `${round2(v)}%` : round2(v).toLocaleString();

  const value = divide(num.value, den.value);

  let breakdown: MetricResult['breakdown'];
  if (config.groupBy || config.dimension) {
    // Across datasets, values are matched in their normalised form.
    const match = config.dimension ? dimensionValueKey : (label: string) => label;
    const tops = new Map((num.breakdown ?? []).map((b) => [match(b.label), b.value]));
    breakdown = (den.breakdown ?? [])
      .flatMap((b) => {
        const v = divide(tops.get(match(b.label)) ?? 0, b.value);
        return v === null ? [] : [{ label: b.label, value: v }];
      })
      .sort(den.breakdownKind === 'time' ? (a, b) => a.label.localeCompare(b.label) : (a, b) => b.value - a.value);
  }

  let split: MetricSplit | undefined;
  if (num.split && den.split) {
    const topColumns = new Map(num.split.columns.map((c) => [c.label, c.value]));
    const topCells = new Map(num.split.cells.map((c) => [cellKey(c), c.value]));
    const over = <T extends { value: number }>(items: T[], top: (item: T) => number | undefined): T[] =>
      items.flatMap((item) => {
        const v = divide(top(item) ?? 0, item.value);
        return v === null ? [] : [{ ...item, value: v }];
      });
    split = {
      ...(den.split.kind ? { kind: den.split.kind } : {}),
      columns: sortColumns(over(den.split.columns, (c) => topColumns.get(c.label)), den.split.kind === 'time'),
      cells: over(den.split.cells, (c) => topCells.get(cellKey(c))),
      total: divide(num.split.total, den.split.total),
    };
  }

  let comparison: MetricResult['comparison'];
  if (config.comparison && value !== null) {
    let previousValue: number | null = null;
    if (config.comparison.type === 'target') previousValue = config.comparison.target ?? 0;
    else {
      const range = getPeriodRange(config);
      if (range) {
        const ms = range.end.getTime() - range.start.getTime();
        const previous = await runRatio(
          organisationId,
          {
            ...config,
            groupBy: undefined,
            dimension: undefined,
            splitBy: undefined,
            dateLevel: undefined,
            comparison: undefined,
            dateWindow: 'custom',
            dateFrom: new Date(range.start.getTime() - ms).toISOString(),
            dateTo: range.start.toISOString(),
          },
          fields,
          undefined,
          filters,
        );
        previousValue = previous.value;
      }
    }
    if (previousValue !== null) {
      const changePercent =
        previousValue === 0 ? (value === 0 ? 0 : 100) : round2(((value - previousValue) / previousValue) * 100);
      comparison = {
        type: config.comparison.type,
        previousValue,
        changePercent,
        direction: changePercent > 0 ? 'up' : changePercent < 0 ? 'down' : 'flat',
      };
    }
  }

  return {
    value,
    formattedValue: format(value),
    valueFormat: config.percent ? 'percent' : 'number',
    ...(breakdown ? { breakdown } : {}),
    ...(breakdown && den.breakdownKind ? { breakdownKind: den.breakdownKind } : {}),
    ...(breakdown && den.periods ? { periods: den.periods } : {}),
    ...(split ? { split } : {}),
    ...(comparison ? { comparison } : {}),
  };
}

// ── Custom-field path ────────────────────────────────────────────────────────
// Loads the organisation's rows (built-in filters already applied by the
// database), then filters, windows, groups and aggregates in memory. Org
// scope is always part of the database query.

/** Most rows a custom-field metric reads; HR datasets sit far below this. */
export const ATTRIBUTE_ROW_LIMIT = 50_000;

export type Row = Record<string, any> & { attributes?: unknown };

export function readValue(row: Row, field: MetricField): unknown {
  if (field.calc) return field.calc.run(row);
  if (field.related) return field.related.read(row);
  if (field.attribute) {
    const attrs = row.attributes && typeof row.attributes === 'object' ? (row.attributes as Record<string, unknown>) : {};
    const v = attrs[field.attribute];
    if (v == null) return null;
    if (field.type === 'number') return typeof v === 'number' ? v : Number.isFinite(Number(v)) ? Number(v) : null;
    if (field.type === 'date') {
      const d = new Date(String(v));
      return Number.isNaN(d.getTime()) ? null : d;
    }
    return String(v);
  }
  const v = row[field.column as string];
  if (v == null) return null;
  if (typeof v === 'object' && typeof v.toNumber === 'function') return v.toNumber();
  return v;
}

function comparable(v: unknown, type: FieldValueType): number | string | null {
  if (v == null) return null;
  if (type === 'date') {
    const d = v instanceof Date ? v : new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  if (type === 'number') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return String(v);
}

export function matchesFilter(row: Row, filter: MetricFilter, fields: MetricFieldRegistry): boolean {
  const field = fields[filter.field];
  if (!field) return false;
  const actual = comparable(readValue(row, field), field.type);
  const want = (v: unknown) => comparable(v, field.type);
  switch (filter.operator) {
    case 'is_null':
      return actual === null;
    case 'is_not_null':
      return actual !== null;
    case 'equals':
      return actual !== null && actual === want(filter.value);
    case 'not_equals':
      // Matches Prisma's `not`, which leaves out nulls.
      return actual !== null && actual !== want(filter.value);
    case 'in':
      return actual !== null && Array.isArray(filter.value) && filter.value.map(want).includes(actual);
    case 'not_in':
      return actual !== null && Array.isArray(filter.value) && !filter.value.map(want).includes(actual);
    case 'contains':
      return typeof actual === 'string' && actual.toLowerCase().includes(String(filter.value ?? '').toLowerCase());
    case 'greater_than': {
      const w = want(filter.value);
      return actual !== null && w !== null && actual > w;
    }
    case 'less_than': {
      const w = want(filter.value);
      return actual !== null && w !== null && actual < w;
    }
    case 'between': {
      const [from, to] = (filter.value as unknown[]).map(want);
      return actual !== null && from != null && to != null && actual >= from && actual <= to;
    }
  }
}

/** Each record's number, for a chart of how they are spread. */
const numbersOf = (rows: Row[], field: MetricField): number[] =>
  rows.map((r) => readValue(r, field)).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

function measure(rows: Row[], field: MetricField, config: MetricConfig, fields: MetricFieldRegistry): number {
  switch (config.aggregation) {
    case 'count':
      return rows.length;
    case 'distinct_count':
      return new Set(rows.map((r) => readValue(r, field)).filter((v) => v != null && v !== '').map((v) => (v instanceof Date ? v.toISOString() : String(v)))).size;
    case 'rate': {
      if (rows.length === 0) return 0;
      const hits = rows.filter((r) => config.rateFilters.every((f) => matchesFilter(r, f, fields))).length;
      return round2((hits / rows.length) * 100);
    }
    default: {
      const nums = rows.map((r) => readValue(r, field)).filter((v): v is number => typeof v === 'number');
      if (nums.length === 0) return 0;
      if (config.aggregation === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (config.aggregation === 'average') return nums.reduce((a, b) => a + b, 0) / nums.length;
      if (config.aggregation === 'min') return Math.min(...nums);
      return Math.max(...nums);
    }
  }
}

/** Most pairs of groups a second breakdown may have; a chart or table is unreadable long before this. */
export const SPLIT_CELL_LIMIT = 5_000;

/** Periods run oldest first, groups largest first, and records with no value always come last. */
function sortColumns<T extends { label: string; value: number }>(columns: T[], isTime: boolean): T[] {
  return [...columns].sort((a, b) => {
    if ((a.label === EMPTY_SPLIT_LABEL) !== (b.label === EMPTY_SPLIT_LABEL)) return a.label === EMPTY_SPLIT_LABEL ? 1 : -1;
    return isTime ? a.label.localeCompare(b.label) : b.value - a.value || a.label.localeCompare(b.label);
  });
}

/** Every period from the first to the last, so a month with no records shows as zero instead of vanishing. */
export function periodsBetween(first: Date, last: Date, grain: DatasetGrain): string[] {
  const end = periodLabel(last, grain);
  const labels: string[] = [];
  const monthly = { month: 1, quarter: 3, year: 12 }[grain as 'month' | 'quarter' | 'year'];
  for (let i = 0; i < 1_000; i++) {
    // Counted from the first of the month: adding a month to the 31st would skip one.
    const at = monthly
      ? new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + i * monthly, 1))
      : new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate() + i * (grain === 'week' ? 7 : 1)));
    const label = periodLabel(at, grain);
    labels.push(label);
    if (label >= end) break;
  }
  return labels;
}

/**
 * The periods whose value covers only part of them, so a half-finished month is
 * never read as a fall. `range` is the metric's dates, when they are on the same
 * field as the breakdown.
 */
export function incompletePeriods(
  labels: string[],
  grain: DatasetGrain,
  range: { start: Date; end: Date } | null,
  now: Date = new Date(),
): string[] {
  const current = periodLabel(now, grain);
  const shared = (a: Date, b: Date) => (periodLabel(a, grain) === periodLabel(b, grain) ? periodLabel(a, grain) : undefined);
  const cut = new Set(
    range
      ? [
          shared(range.start, new Date(range.start.getTime() - 1)),
          // The last day counts in full: most dates carry no time.
          shared(range.end, new Date(range.end.getTime() + 86_400_000)),
        ]
      : [],
  );
  return labels.filter((l) => l >= current || cut.has(l));
}

async function runAttributeMetric(
  delegate: any,
  field: MetricField,
  config: MetricConfig,
  scope: Record<string, unknown>,
  fields: MetricFieldRegistry,
  opts: {
    shared?: { canonical: (value: string) => string; grain?: DatasetGrain };
    /** An extra check on each row, for filters the database cannot apply. */
    keepRow?: (row: Row) => boolean;
    organisationId: string;
    spread?: SpreadKind;
  },
): Promise<MetricResult> {
  const { shared, keepRow } = opts;
  const used = fieldsUsedBy(config).flatMap((k) => [k, ...(fields[k]!.calc?.reads ?? [])]).map((k) => fields[k]!);
  const select: Record<string, true> = { id: true, attributes: true };
  for (const f of used) {
    const column = f.column ?? f.related?.own.column;
    if (column) select[column] = true;
  }

  // Built-in base filters go to the database; custom ones are checked here.
  const where = { ...scope };
  applyFilters(where, config.filters, fields);
  const loaded: Row[] = await delegate.findMany({ where, select, take: ATTRIBUTE_ROW_LIMIT + 1 });
  if (loaded.length > ATTRIBUTE_ROW_LIMIT) {
    return errorResult(`This metric reads more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString()} rows; add a filter.`);
  }
  const problem = await attachRelated(opts.organisationId, loaded, used, fields);
  if (problem) return errorResult(problem);
  const customFilters = config.filters.filter((f) => readFromRow(fields[f.field]));
  const base = loaded.filter((r) => (!keepRow || keepRow(r)) && customFilters.every((f) => matchesFilter(r, f, fields)));

  const dateField = config.dateField ? fields[config.dateField] : undefined;
  const range = dateField ? getPeriodRange(config) : null;
  const within = (rows: Row[], start: Date, end: Date, endInclusive = true) =>
    rows.filter((r) => {
      const t = comparable(readValue(r, dateField!), 'date') as number | null;
      return t !== null && t >= start.getTime() && (endInclusive ? t <= end.getTime() : t < end.getTime());
    });
  const current = range ? within(base, range.start, range.end) : base;

  const value = measure(current, field, config, fields);
  let spread: Spread | undefined;

  // A date level chosen for the card beats the dataset's own period.
  const grainOf = (f: MetricField): DatasetGrain | undefined => (f.type === 'date' ? (config.dateLevel ?? f.grain) : undefined);
  const groupGrain = config.groupBy ? (shared?.grain ?? grainOf(fields[config.groupBy]!)) : undefined;

  let breakdown: MetricResult['breakdown'];
  let split: MetricSplit | undefined;
  if (config.groupBy) {
    const groupField = fields[config.groupBy]!;
    const grain = groupGrain;
    // Keyed by the value, or for a shared dimension by its normalised form.
    const groups = new Map<string, { label: string; rows: Row[] }>();
    for (const r of current) {
      const g = readValue(r, groupField);
      if (g == null || g === '') continue;
      let label = g instanceof Date ? periodLabel(g, grain ?? 'day') : String(g);
      if (shared) label = shared.canonical(label);
      const key = shared ? dimensionValueKey(label) : label;
      if (!key) continue;
      const group = groups.get(key);
      if (group) group.rows.push(r);
      else groups.set(key, { label, rows: [r] });
    }
    if (opts.spread === 'box') {
      const drawn = boxes(new Map([...groups.values()].map((g) => [g.label, numbersOf(g.rows, field)])));
      if (grain) drawn.boxes.sort((a, b) => a.label.localeCompare(b.label));
      spread = { kind: 'box', count: numbersOf(current, field).length, ...drawn, ...(drawn.boxes.length ? {} : { tooFew: true as const }) };
    }
    breakdown = [...groups.values()]
      .map(({ label, rows }) => ({ label, value: round2(measure(rows, field, config, fields)) }))
      .sort(grain ? (a, b) => a.label.localeCompare(b.label) : (a, b) => b.value - a.value);

    if (config.dateLevel && grain && config.aggregation === 'count' && breakdown.length > 1) {
      const times = [...groups.values()].flatMap((g) => g.rows).map((r) => (readValue(r, groupField) as Date).getTime());
      const [first, last] = times.reduce(([lo, hi], t) => [Math.min(lo, t), Math.max(hi, t)], [Infinity, -Infinity]);
      const counted = new Map(breakdown.map((b) => [b.label, b.value]));
      const labels = periodsBetween(new Date(first), new Date(last), grain);
      // Past the cap the periods are too many to fill in: show only those with records.
      if (labels.at(-1) === breakdown.at(-1)!.label) breakdown = labels.map((label) => ({ label, value: counted.get(label) ?? 0 }));
    }

    if (config.splitBy) {
      const splitField = fields[config.splitBy]!;
      const splitGrain = grainOf(splitField);
      const columns = new Map<string, Row[]>();
      const cells: MetricSplit['cells'] = [];
      const inTable = [...groups.values()];
      for (const { label: row, rows } of inTable) {
        const byColumn = new Map<string, Row[]>();
        for (const r of rows) {
          const v = readValue(r, splitField);
          const column = v == null || v === '' ? EMPTY_SPLIT_LABEL : v instanceof Date ? periodLabel(v, splitGrain ?? 'day') : String(v);
          for (const map of [byColumn, columns]) {
            const list = map.get(column);
            if (list) list.push(r);
            else map.set(column, [r]);
          }
        }
        for (const [column, list] of byColumn) {
          const n =
            config.aggregation === 'rate'
              ? list.length
              : config.aggregation === 'average'
                ? list.filter((r) => typeof readValue(r, field) === 'number').length
                : undefined;
          cells.push({ row, column, value: round2(measure(list, field, config, fields)), ...(n === undefined ? {} : { n }) });
        }
        if (cells.length > SPLIT_CELL_LIMIT) {
          return errorResult(`These two breakdowns make more than ${SPLIT_CELL_LIMIT.toLocaleString()} combinations; choose a field with fewer values.`);
        }
      }
      const shown = inTable.flatMap((g) => g.rows);
      split = {
        ...(splitGrain ? { kind: 'time' as const } : {}),
        columns: sortColumns([...columns].map(([label, rows]) => ({ label, value: round2(measure(rows, field, config, fields)) })), Boolean(splitGrain)),
        cells,
        total: round2(measure(shown, field, config, fields)),
        ...(current.length > shown.length ? { withoutRow: current.length - shown.length } : {}),
      };
    }
  }

  if (opts.spread === 'histogram') {
    const bins = histogram(numbersOf(current, field));
    spread = { kind: 'histogram', count: numbersOf(current, field).length, bins, ...(bins.length ? {} : { tooFew: true as const }) };
  } else if (opts.spread === 'scatter' && config.compareWith) {
    const other = fields[config.compareWith]!;
    const pairs = current.flatMap((r) => {
      const [x, y] = [readValue(r, other), readValue(r, field)];
      return typeof x === 'number' && typeof y === 'number' ? [[x, y] as const] : [];
    });
    const drawn = scatter(pairs);
    spread = { kind: 'scatter', count: pairs.length, ...drawn, ...(drawn.points ? {} : { tooFew: true as const }), x: { label: other.label, format: valueFormatOf(other, config.aggregation) } };
  }

  let comparison: MetricResult['comparison'];
  if (config.comparison) {
    let previousValue: number | null = null;
    if (config.comparison.type === 'target') previousValue = config.comparison.target ?? 0;
    else if (range) {
      const ms = range.end.getTime() - range.start.getTime();
      const prev = within(base, new Date(range.start.getTime() - ms), range.start, false);
      previousValue = measure(prev, field, config, fields);
    }
    if (previousValue !== null) {
      const changePercent =
        previousValue === 0 ? (value === 0 ? 0 : 100) : round2(((value - previousValue) / previousValue) * 100);
      comparison = {
        type: config.comparison.type,
        previousValue,
        changePercent,
        direction: changePercent > 0 ? 'up' : changePercent < 0 ? 'down' : 'flat',
      };
    }
  }

  return {
    value,
    formattedValue: formatValue(field, value, config.aggregation),
    valueFormat: valueFormatOf(field, config.aggregation),
    ...(NEEDS_RECORDS.includes(config.aggregation) &&
    !current.some((r) => config.aggregation === 'rate' || typeof readValue(r, field) === 'number')
      ? { noData: true as const }
      : {}),
    ...(breakdown ? { breakdown } : {}),
    ...(breakdown && groupGrain
      ? {
          breakdownKind: 'time' as const,
          periods: {
            grain: groupGrain,
            incomplete: incompletePeriods(breakdown.map((b) => b.label), groupGrain, config.dateField === config.groupBy ? range : null),
          },
        }
      : {}),
    ...(split ? { split } : {}),
    ...(spread ? { spread } : {}),
    ...(comparison ? { comparison } : {}),
  };
}

// ── Custom-card presets ──────────────────────────────────────────────────────
// Proves the registry/executeMetric pipeline end-to-end before a full card
// builder UI exists. Keys here must stay in sync with the `metricKey` options
// in apps/web/lib/widgets/registry.ts (WIDGET_REGISTRY['custom-card']).

export const CUSTOM_CARD_PRESETS: Record<string, { label: string; config: MetricConfig }> = {
  // Everyone employed today, people on leave included: the same number as the Total Headcount card.
  'active-headcount': {
    label: 'Active Headcount',
    config: {
      field: 'employee.headcount',
      aggregation: 'count',
      filters: [],
      rateFilters: [],
    },
  },
  'headcount-by-level': {
    label: 'Headcount by Level',
    config: {
      field: 'employee.headcount',
      aggregation: 'count',
      filters: [],
      rateFilters: [],
      groupBy: 'employee.level',
    },
  },
  'avg-accepted-offer-salary': {
    label: 'Avg Accepted Offer Salary',
    config: {
      field: 'offer.baseSalary',
      aggregation: 'average',
      filters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }],
      rateFilters: [],
      dateField: 'offer.extendedAt',
      dateWindow: 'all_time',
    },
  },
  'recent-hires-30d': {
    label: 'Hires (Last 30 Days)',
    config: {
      field: 'employee.count',
      aggregation: 'count',
      filters: [],
      rateFilters: [],
      dateField: 'employee.startDate',
      dateWindow: 'last_30',
      comparison: { type: 'previous_period' },
    },
  },
  'offer-acceptance-rate': {
    label: 'Offer Acceptance Rate',
    config: {
      field: 'offer.count',
      aggregation: 'rate',
      filters: [],
      rateFilters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }],
      dateField: 'offer.extendedAt',
      dateWindow: 'all_time',
    },
  },
  // Rate over a period (F3.4): leavers in the last year ÷ average headcount, like the Attrition Rate card.
  'attrition-rate-12m': {
    label: 'Attrition Rate (Last 12 Months)',
    config: {
      field: 'employee.count',
      aggregation: 'ratio',
      measure: 'count',
      filters: [],
      rateFilters: [],
      dateField: 'employee.endDate',
      dateWindow: 'last_365',
      denominator: {
        field: 'employee.headcount',
        aggregation: 'count',
        filters: [],
      },
      percent: true,
    },
  },
  // A ratio across two datasets (F3.4).
  'applications-per-open-role': {
    label: 'Applications per Open Role',
    config: {
      field: 'application.count',
      aggregation: 'ratio',
      measure: 'count',
      filters: [{ field: 'application.status', operator: 'equals', value: 'ACTIVE' }],
      rateFilters: [],
      denominator: {
        field: 'pipelineRole.count',
        aggregation: 'count',
        filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'OPEN' }],
      },
    },
  },
};
