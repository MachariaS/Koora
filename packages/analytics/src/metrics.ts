import { z } from 'zod';
import { prisma } from '@koora/db';

// ── Field registry ───────────────────────────────────────────────────────────
// Whitelist of fields that the custom-card metric engine is allowed to query.
// Every MetricConfig is validated against this registry before any Prisma
// query is built — `field`, `groupBy`, `dateField` and every `filters[].field`
// must resolve here and (except for `field` itself) belong to the same model.

export type MetricModel = 'employee' | 'pipelineRole' | 'application' | 'offer';
export type FieldValueType = 'number' | 'string' | 'enum' | 'date';
export type Aggregation = 'count' | 'sum' | 'average' | 'min' | 'max' | 'rate';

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
}

export const METRIC_FIELDS: Record<string, MetricField> = {
  'employee.count': { label: 'Employee count', model: 'employee', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'employee.department': { label: 'Department', model: 'employee', column: 'department', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.level': { label: 'Level', model: 'employee', column: 'level', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.location': { label: 'Location', model: 'employee', column: 'location', type: 'string', aggregations: [], groupable: true, filterable: true },
  'employee.employmentType': { label: 'Employment type', model: 'employee', column: 'employmentType', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'] },
  'employee.status': { label: 'Employee status', model: 'employee', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['ACTIVE', 'INACTIVE', 'ON_LEAVE'] },
  'employee.startDate': { label: 'Start date', model: 'employee', column: 'startDate', type: 'date', aggregations: [], groupable: false, filterable: true },
  'employee.endDate': { label: 'End date', model: 'employee', column: 'endDate', type: 'date', aggregations: [], groupable: false, filterable: true },

  'pipelineRole.count': { label: 'Open role count', model: 'pipelineRole', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'pipelineRole.status': { label: 'Role status', model: 'pipelineRole', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['OPEN', 'FILLED', 'CLOSED', 'ON_HOLD'] },
  'pipelineRole.department': { label: 'Role department', model: 'pipelineRole', column: 'department', type: 'string', aggregations: [], groupable: true, filterable: true },
  'pipelineRole.openedAt': { label: 'Role opened date', model: 'pipelineRole', column: 'openedAt', type: 'date', aggregations: [], groupable: false, filterable: true },

  'application.count': { label: 'Application count', model: 'application', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'application.stage': { label: 'Pipeline stage', model: 'application', column: 'stage', type: 'string', aggregations: [], groupable: true, filterable: true },
  'application.status': { label: 'Application status', model: 'application', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN'] },
  'application.source': { label: 'Source', model: 'application', column: 'source', type: 'string', aggregations: [], groupable: true, filterable: true },

  'offer.count': { label: 'Offer count', model: 'offer', column: null, type: 'number', aggregations: ['count', 'rate'], groupable: false, filterable: false, format: 'number' },
  'offer.baseSalary': { label: 'Offer base salary', model: 'offer', column: 'baseSalary', type: 'number', aggregations: ['sum', 'average', 'min', 'max'], groupable: false, filterable: true, format: 'currency' },
  'offer.status': { label: 'Offer status', model: 'offer', column: 'status', type: 'enum', aggregations: [], groupable: true, filterable: true, enumValues: ['PENDING', 'ACCEPTED', 'DECLINED', 'RESCINDED'] },
  'offer.extendedAt': { label: 'Offer extended date', model: 'offer', column: 'extendedAt', type: 'date', aggregations: [], groupable: false, filterable: true },
};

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

export const metricConfigSchema = z.object({
  field: z.string(),
  aggregation: z.enum(['count', 'sum', 'average', 'min', 'max', 'rate']),
  filters: z.array(metricFilterSchema).default([]),
  // Additional filters applied on top of `filters` to compute the numerator
  // when `aggregation === 'rate'`; the denominator is `filters` alone.
  rateFilters: z.array(metricFilterSchema).default([]),
  groupBy: z.string().optional(),
  dateField: z.string().optional(),
  dateWindow: z.enum(['last_7', 'last_30', 'last_90', 'last_365', 'this_year', 'all_time', 'custom']).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  comparison: metricComparisonSchema.optional(),
});
export type MetricConfig = z.infer<typeof metricConfigSchema>;

export interface MetricResult {
  value: number | null;
  formattedValue: string;
  breakdown?: Array<{ label: string; value: number }>;
  comparison?: {
    type: 'previous_period' | 'target';
    previousValue: number;
    changePercent: number;
    direction: 'up' | 'down' | 'flat';
  };
  error?: string;
}

function errorResult(message: string): MetricResult {
  return { value: null, formattedValue: '—', error: message };
}

// ── Formatting ───────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100;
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

function validateFilterValue(filter: MetricFilter, field: MetricField): string | null {
  if (filter.operator === 'between' && !(Array.isArray(filter.value) && filter.value.length === 2)) {
    return `Operator "between" requires two values for field: ${filter.field}`;
  }
  if (filter.operator === 'contains' && field.type !== 'string') {
    return `Operator "contains" is only supported for text fields: ${filter.field}`;
  }
  return null;
}

function applyFilters(where: Record<string, unknown>, filters: MetricConfig['filters']): void {
  for (const filter of filters) {
    const field = METRIC_FIELDS[filter.field];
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

function applyDateWindow(where: Record<string, unknown>, config: MetricConfig): void {
  if (!config.dateField) return;
  const dateField = METRIC_FIELDS[config.dateField];
  if (!dateField?.column) return;

  const range = getPeriodRange(config);
  if (!range) return;

  const existing = (where[dateField.column] as Record<string, unknown> | undefined) ?? {};
  where[dateField.column] = { ...existing, gte: range.start, lte: range.end };
}

function buildEmployeeWhere(organisationId: string, config: MetricConfig): Record<string, unknown> {
  const where: Record<string, unknown> = { organisationId };
  applyFilters(where, config.filters);
  applyDateWindow(where, config);
  return where;
}

function buildPipelineRoleWhere(organisationId: string, config: MetricConfig): Record<string, unknown> {
  const where: Record<string, unknown> = { organisationId };
  applyFilters(where, config.filters);
  applyDateWindow(where, config);
  return where;
}

function buildApplicationWhere(organisationId: string, config: MetricConfig): Record<string, unknown> {
  const where: Record<string, unknown> = { pipelineRole: { organisationId } };
  applyFilters(where, config.filters);
  applyDateWindow(where, config);
  return where;
}

function buildOfferWhere(organisationId: string, config: MetricConfig): Record<string, unknown> {
  const where: Record<string, unknown> = { organisationId };
  applyFilters(where, config.filters);
  applyDateWindow(where, config);
  return where;
}

// ── Query execution ──────────────────────────────────────────────────────────

function aggKeyFor(aggregation: Aggregation): '_count' | '_sum' | '_avg' | '_min' | '_max' {
  switch (aggregation) {
    case 'count':
    case 'rate':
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
): Promise<number> {
  const { aggregation } = config;
  const column = field.column;

  if (aggregation === 'rate') {
    const numeratorWhere = { ...where };
    applyFilters(numeratorWhere, config.rateFilters);
    const [numerator, denominator]: [number, number] = await Promise.all([
      delegate.count({ where: numeratorWhere }),
      delegate.count({ where }),
    ]);
    return denominator > 0 ? round2((numerator / denominator) * 100) : 0;
  }

  if (aggregation === 'count') {
    return delegate.count({ where });
  }

  const result = await delegate.aggregate({ where, [aggKeyFor(aggregation)]: { [column as string]: true } });
  return extractAggValue(result, aggregation, column);
}

async function computeComparison(
  delegate: any,
  field: MetricField,
  config: MetricConfig,
  where: Record<string, unknown>,
  value: number,
): Promise<MetricResult['comparison']> {
  const { comparison } = config;
  if (!comparison) return undefined;

  let previousValue: number;

  if (comparison.type === 'target') {
    previousValue = comparison.target ?? 0;
  } else {
    const dateField = config.dateField ? METRIC_FIELDS[config.dateField] : undefined;
    const range = config.dateField ? getPeriodRange(config) : null;
    if (!dateField?.column || !range) return undefined;

    const durationMs = range.end.getTime() - range.start.getTime();
    const previousWhere = {
      ...where,
      [dateField.column]: { gte: new Date(range.start.getTime() - durationMs), lt: range.start },
    };
    previousValue = await computeScalarValue(delegate, field, config, previousWhere);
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
): Promise<MetricResult> {
  const { aggregation, groupBy } = config;
  const column = field.column;

  let breakdown: Array<{ label: string; value: number }> | undefined;
  if (groupBy) {
    const groupField = METRIC_FIELDS[groupBy]!;
    const groupColumn = groupField.column as string;

    if (aggregation === 'rate') {
      const numeratorWhere = { ...where };
      applyFilters(numeratorWhere, config.rateFilters);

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

  const value = await computeScalarValue(delegate, field, config, where);
  const formattedValue = formatValue(field, value, aggregation);
  const comparison = await computeComparison(delegate, field, config, where, value);

  return {
    value,
    formattedValue,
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
export function validateMetricConfig(rawConfig: unknown): MetricValidation {
  const errorResult = (error: string): MetricValidation => ({ ok: false, error });
  const parsed = metricConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    return errorResult(parsed.error.issues[0]?.message ?? 'Invalid metric configuration.');
  }
  const config = parsed.data;

  const field = METRIC_FIELDS[config.field];
  if (!field) return errorResult(`Unknown field: ${config.field}`);
  if (!field.aggregations.includes(config.aggregation)) {
    return errorResult(`Aggregation "${config.aggregation}" is not supported for "${config.field}".`);
  }

  for (const filter of config.filters) {
    const filterField = METRIC_FIELDS[filter.field];
    if (!filterField || !filterField.filterable || filterField.model !== field.model) {
      return errorResult(`Invalid filter field: ${filter.field}`);
    }
    const filterError = validateFilterValue(filter, filterField);
    if (filterError) return errorResult(filterError);
  }

  if (config.aggregation === 'rate') {
    for (const filter of config.rateFilters) {
      const filterField = METRIC_FIELDS[filter.field];
      if (!filterField || !filterField.filterable || filterField.model !== field.model) {
        return errorResult(`Invalid rate filter field: ${filter.field}`);
      }
      const filterError = validateFilterValue(filter, filterField);
      if (filterError) return errorResult(filterError);
    }
  }

  if (config.groupBy) {
    const groupField = METRIC_FIELDS[config.groupBy];
    if (!groupField || !groupField.groupable || groupField.model !== field.model) {
      return errorResult(`Invalid groupBy field: ${config.groupBy}`);
    }
  }

  if (config.dateField) {
    const dateField = METRIC_FIELDS[config.dateField];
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
      if (!config.dateField) {
        return errorResult('Comparison type "previous_period" requires a dateField.');
      }
      if (!getPeriodRange(config)) {
        return errorResult('Comparison type "previous_period" requires a dateWindow or a valid custom date range.');
      }
    }
  }

  return { ok: true, config, field };
}

/** Resolves a config's date window to concrete dates, or null when it has none. */
export function resolveMetricWindow(config: MetricConfig): { start: Date; end: Date } | null {
  return config.dateField ? getPeriodRange(config) : null;
}

export async function executeMetric(organisationId: string, rawConfig: unknown): Promise<MetricResult> {
  const checked = validateMetricConfig(rawConfig);
  if (!checked.ok) return errorResult(checked.error);
  const { config, field } = checked;

  switch (field.model) {
    case 'employee':
      return runMetricQuery(prisma.employee, field, config, buildEmployeeWhere(organisationId, config));
    case 'pipelineRole':
      return runMetricQuery(prisma.pipelineRole, field, config, buildPipelineRoleWhere(organisationId, config));
    case 'application':
      return runMetricQuery(prisma.application, field, config, buildApplicationWhere(organisationId, config));
    case 'offer':
      return runMetricQuery(prisma.offer, field, config, buildOfferWhere(organisationId, config));
  }
}

// ── Custom-card presets ──────────────────────────────────────────────────────
// Proves the registry/executeMetric pipeline end-to-end before a full card
// builder UI exists. Keys here must stay in sync with the `metricKey` options
// in apps/web/lib/widgets/registry.ts (WIDGET_REGISTRY['custom-card']).

export const CUSTOM_CARD_PRESETS: Record<string, { label: string; config: MetricConfig }> = {
  'active-headcount': {
    label: 'Active Headcount',
    config: {
      field: 'employee.count',
      aggregation: 'count',
      filters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }],
      rateFilters: [],
    },
  },
  'headcount-by-level': {
    label: 'Headcount by Level',
    config: {
      field: 'employee.count',
      aggregation: 'count',
      filters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }],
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
    },
  },
};
