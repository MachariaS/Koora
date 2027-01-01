import { z } from 'zod';
import { prisma, dimensionValueKey, type Dimension } from '@koora/db';
import {
  canonicaliserFrom,
  dimensionFieldFor,
  getMetricFields,
  isDatasetModel,
  modelLabelFor,
  readValue,
  MEMBER_ACCESS,
  METRIC_FIELDS,
  type CoreModel,
  type DashboardFilters,
  type FilterNote,
  type MetricAccess,
  type MetricField,
  type MetricFieldRegistry,
  type MetricModel,
  type Row,
} from './metrics';

// ── Filters on any field ─────────────────────────────────────────────────────
// A dashboard filter is a field from the registry and the values to keep.
// Filters only ever add conditions to a query that is already limited to the
// organisation, so they can narrow a number but never widen it. A card whose
// records cannot carry a filter says so instead of dropping it in silence.

export const MAX_FIELD_FILTERS = 10;
export const MAX_FILTER_VALUES = 50;

export const fieldFilterSchema = z.object({
  field: z.string().min(1).max(200),
  /** Keeps records with any of these values. */
  values: z.array(z.string().min(1).max(200)).min(1).max(MAX_FILTER_VALUES),
});
export type FieldFilter = z.infer<typeof fieldFilterSchema>;
export const fieldFiltersSchema = z.array(fieldFilterSchema).max(MAX_FIELD_FILTERS);

/** What a breakdown filters by when clicked: the department filter, or a field's key. */
export type FilterKey = string;
export const DEPARTMENT_FILTER: FilterKey = 'department';

/** Whether a key names a custom field or a dataset's field, which METRIC_FIELDS does not hold. */
export function isCustomFieldKey(key: string): boolean {
  return key.includes('.attr.') || key.includes('.calc.') || key.includes('.rel.') || isDatasetModel(key.split('.')[0]!);
}

/**
 * The filter that stands for a field, or null when it cannot be one. Fields
 * that carry a shared dimension share one filter: every department field goes
 * by the department filter, and every location field by the employee location.
 * Fields that name people are never filters.
 */
export function filterKeyFor(key: string, fields: MetricFieldRegistry): FilterKey | null {
  const field = fields[key];
  if (!field || field.calc || !field.groupable || !field.filterable || field.grain) return null;
  if (field.type !== 'string' && field.type !== 'enum') return null;
  // A linked field is not on the record itself, so a whole dashboard cannot be filtered by it, unless it
  // stands for a shared one. A rating names people too: filtered to one, every other card would be about them (F5).
  if ((field.related && !field.dimension) || field.personal) return null;
  if (field.dimension === 'department') return DEPARTMENT_FILTER;
  if (field.dimension === 'location') return 'employee.location';
  if (field.dimension) return null;
  return key;
}

export interface FilterFieldOption {
  key: string;
  label: string;
  /** The records it belongs to, e.g. "Employees". */
  dataset: string;
}

/** The fields a dashboard can be filtered by, besides department. Pure. */
export function filterFieldOptions(fields: MetricFieldRegistry, access: MetricAccess = MEMBER_ACCESS): FilterFieldOption[] {
  return Object.entries(fields)
    .filter(([key, f]) => filterKeyFor(key, fields) === key && (access.restricted || !f.restricted))
    .map(([key, f]) => ({ key, label: f.label, dataset: modelLabelFor(f.model, fields) }));
}

/** How a record type reaches a filter's field: its own field, or through the role or application it belongs to. */
interface Reach {
  path: string[];
  key: string;
  field: MetricField;
}

function reach(key: string, model: MetricModel, fields: MetricFieldRegistry, access: MetricAccess): Reach | null {
  const field = fields[key];
  if (!field) return null;
  if (field.model === model) return { path: [], key, field };
  if (field.model === 'pipelineRole' && model === 'application') return { path: ['pipelineRole'], key, field };
  if (field.model === 'pipelineRole' && model === 'offer') return { path: ['application', 'pipelineRole'], key, field };
  if (field.model === 'application' && model === 'offer') return { path: ['application'], key, field };
  if (field.dimension) {
    const own = dimensionFieldFor(model, field.dimension, fields);
    if (own && (access.restricted || !fields[own]!.restricted)) return { path: [], key: own, field: fields[own]! };
  }
  return null;
}

/**
 * Splits a dashboard's field filters into those every one of these record
 * types can follow and notes about the rest. All or nothing: filtering one
 * side of a ratio would give a misleading number. Pure.
 */
export function fitFieldFilters(
  models: MetricModel[],
  filters: readonly FieldFilter[] | undefined,
  fields: MetricFieldRegistry,
  access: MetricAccess = MEMBER_ACCESS,
): { filters: FieldFilter[]; notes: FilterNote[] } {
  const fit: FieldFilter[] = [];
  const notes: FilterNote[] = [];
  for (const filter of filters ?? []) {
    const field = fields[filter.field];
    if (!field || filterKeyFor(filter.field, fields) !== filter.field) {
      notes.push({ badge: 'Filter not applied', detail: 'One of the dashboard filters uses a field that is no longer available.' });
      continue;
    }
    if (field.restricted && !access.restricted) {
      notes.push({ badge: 'Filter not applied', detail: 'One of the dashboard filters uses a field only Owners and Admins can see.' });
      continue;
    }
    const missing = models.filter((m) => !reach(filter.field, m, fields, access));
    if (missing.length) {
      notes.push({
        badge: `${field.label} not applied`,
        detail: `The ${field.label} filter does not apply: ${missing.map((m) => modelLabelFor(m, fields)).join(' and ')} ${missing.length === 1 ? 'does' : 'do'} not record it.`,
      });
      continue;
    }
    fit.push(filter);
  }
  return { filters: fit, notes };
}

// ── Building the query conditions ────────────────────────────────────────────

/** The filters in force, as conditions for each record type. */
export interface FilterScope {
  /** Goes under AND in a database query that is already scoped to the organisation. */
  clauses(model: CoreModel): Array<Record<string, unknown>>;
  /** For dataset rows, whose values are checked in memory. */
  keepRow(model: MetricModel): ((row: Row) => boolean) | undefined;
  /** The fields keepRow reads, so that linked ones can be put on the row first. */
  reads(model: MetricModel): string[];
}

interface Spellings {
  canonical: (value: string) => string;
  /** Every spelling the organisation says means the same as this one. */
  all: (value: string) => string[];
}

const PLAIN: Spellings = { canonical: (v) => v.trim(), all: (v) => [v] };

/** Groups spellings through an organisation's alias table. Pure. */
export function spellingsFrom(aliases: Array<{ aliasKey: string; alias: string; canonical: string }>): Spellings {
  const canonical = canonicaliserFrom(aliases);
  return {
    canonical,
    all: (value) => {
      const name = canonical(value);
      const key = dimensionValueKey(name);
      const same = aliases.filter((a) => dimensionValueKey(a.canonical) === key).map((a) => a.alias);
      return [...new Set([value, name, ...same])];
    },
  };
}

function nest(path: string[], clause: Record<string, unknown>): Record<string, unknown> {
  return path.reduceRight<Record<string, unknown>>((inner, step) => ({ [step]: inner }), clause);
}

function valueClause(field: MetricField, values: readonly string[], spellings: Spellings): Record<string, unknown> {
  if (field.attribute) {
    // Imported values may be stored as text, a number or true/false.
    const variants = values.flatMap((v): Array<string | number | boolean> => [
      v,
      ...(v.trim() !== '' && String(Number(v)) === v ? [Number(v)] : []),
      ...(v === 'true' || v === 'false' ? [v === 'true'] : []),
    ]);
    return { OR: variants.map((equals) => ({ attributes: { path: [field.attribute], equals } })) };
  }
  const column = field.column!;
  if (field.enumValues) {
    const known = values.filter((v) => field.enumValues!.includes(v));
    return known.length ? { [column]: { in: known } } : { id: { in: [] } };
  }
  if (field.dimension) return { [column]: { in: [...new Set(values.flatMap(spellings.all))], mode: 'insensitive' } };
  return { [column]: { in: [...values] } };
}

/** Builds the conditions for filters that already fit. Pure. */
export function buildFilterScope(
  departments: readonly string[] | undefined,
  filters: readonly FieldFilter[] = [],
  fields: MetricFieldRegistry = METRIC_FIELDS,
  spellings: Partial<Record<Dimension, Spellings>> = {},
): FilterScope {
  const spell = (d: Dimension | undefined): Spellings => (d && spellings[d]) || PLAIN;
  const names = departments?.length ? [...new Set(departments.flatMap(spell('department').all))] : undefined;

  return {
    clauses(model) {
      const out: Array<Record<string, unknown>> = [];
      if (names) {
        // An application's or offer's department is its role's.
        const path = model === 'application' ? ['pipelineRole'] : model === 'offer' ? ['application', 'pipelineRole'] : [];
        out.push(nest(path, { department: { in: names } }));
      }
      for (const filter of filters) {
        const r = reach(filter.field, model, fields, { restricted: true });
        // A filter that does not fit was left out earlier; if one gets here, show nothing rather than too much.
        out.push(r ? nest(r.path, valueClause(r.field, filter.values, spell(r.field.dimension))) : { id: { in: [] } });
      }
      return out;
    },
    reads(model) {
      if (!isDatasetModel(model)) return [];
      const department = departments?.length ? dimensionFieldFor(model, 'department', fields) : null;
      return [...(department ? [department] : []), ...filters.flatMap((f) => reach(f.field, model, fields, { restricted: true })?.key ?? [])];
    },
    keepRow(model) {
      if (!isDatasetModel(model)) return undefined;
      const checks: Array<(row: Row) => boolean> = [];
      const check = (field: MetricField | undefined, values: readonly string[]) => {
        if (!field) return checks.push(() => false);
        const shared = field.dimension ? spell(field.dimension) : null;
        const form = (v: string) => (shared ? dimensionValueKey(shared.canonical(v)) : v);
        const keep = new Set(values.map(form));
        return checks.push((row) => {
          const v = readValue(row, field);
          return v != null && keep.has(form(String(v)));
        });
      };
      if (departments?.length) {
        const key = dimensionFieldFor(model, 'department', fields);
        check(key ? fields[key] : undefined, departments);
      }
      for (const filter of filters) check(reach(filter.field, model, fields, { restricted: true })?.field, filter.values);
      return checks.length ? (row) => checks.every((c) => c(row)) : undefined;
    },
  };
}

/** Builds the conditions, reading the organisation's alias table for shared dimensions. */
export async function loadFilterScope(
  organisationId: string,
  departments: readonly string[] | undefined,
  filters: readonly FieldFilter[],
  fields: MetricFieldRegistry,
): Promise<FilterScope | undefined> {
  if (!departments?.length && !filters.length) return undefined;
  const dimensions = new Set<Dimension>();
  if (departments?.length) dimensions.add('department');
  for (const f of filters) if (fields[f.field]?.dimension) dimensions.add(fields[f.field]!.dimension!);
  const spellings: Partial<Record<Dimension, Spellings>> = {};
  if (dimensions.size) {
    const aliases = await prisma.dimensionAlias.findMany({
      where: { organisationId, dimension: { in: [...dimensions] } },
      select: { dimension: true, aliasKey: true, alias: true, canonical: true },
    });
    for (const d of dimensions) spellings[d] = spellingsFrom(aliases.filter((a) => a.dimension === d));
  }
  return buildFilterScope(departments, filters, fields, spellings);
}

/** The registry a set of filters needs: the built-in one, unless a filter names a custom field. */
export async function fieldsForFilters(organisationId: string, filters: readonly FieldFilter[] | undefined): Promise<MetricFieldRegistry> {
  return filters?.some((f) => isCustomFieldKey(f.field)) ? getMetricFields(organisationId) : METRIC_FIELDS;
}

/** Fits a dashboard's department and field filters to a built-in metric, which reads one record type. */
export async function builtinFilterScope(
  organisationId: string,
  model: CoreModel,
  dashboard: Pick<DashboardFilters, 'departments' | 'filters'>,
  access: MetricAccess = MEMBER_ACCESS,
): Promise<{ scope: FilterScope | undefined; notes: FilterNote[]; filters: FieldFilter[]; fields: MetricFieldRegistry }> {
  const fields = await fieldsForFilters(organisationId, dashboard.filters);
  const { filters, notes } = fitFieldFilters([model], dashboard.filters, fields, access);
  return { scope: await loadFilterScope(organisationId, dashboard.departments, filters, fields), notes, filters, fields };
}

// ── Values to choose from ────────────────────────────────────────────────────

export const FILTER_VALUE_LIMIT = 200;
const VALUE_SCAN_LIMIT = 50_000;

/**
 * The values a filter field holds in this organisation, A to Z. Null when the
 * field cannot be filtered on, or the caller may not see it.
 */
export async function listFilterValues(
  organisationId: string,
  key: string,
  access: MetricAccess = MEMBER_ACCESS,
  search = '',
): Promise<{ values: string[]; more: boolean } | null> {
  const fields = await fieldsForFilters(organisationId, [{ field: key, values: ['-'] }]);
  const field = fields[key];
  if (!field || filterKeyFor(key, fields) !== key || (field.restricted && !access.restricted)) return null;

  const found = new Set<string>();
  if (field.enumValues) field.enumValues.forEach((v) => found.add(v));
  else {
    const scope: Record<string, unknown> = isDatasetModel(field.model)
      ? { organisationId, dataset: { organisationId, key: field.model } }
      : field.model === 'application'
        ? { pipelineRole: { organisationId } }
        : { organisationId };
    const delegate = (
      isDatasetModel(field.model)
        ? prisma.datasetRow
        : { employee: prisma.employee, pipelineRole: prisma.pipelineRole, application: prisma.application, offer: prisma.offer }[field.model]
    ) as any;
    const rows: Row[] = field.attribute
      ? await delegate.findMany({ where: scope, select: { attributes: true }, take: VALUE_SCAN_LIMIT })
      : await delegate.findMany({ where: scope, select: { [field.column!]: true }, distinct: [field.column!] });
    for (const row of rows) {
      const v = readValue(row, field);
      if (v != null && String(v).trim() !== '' && String(v).length <= 200) found.add(String(v));
    }
  }
  const wanted = search.trim().toLowerCase();
  const values = [...found]
    .filter((v) => !wanted || v.toLowerCase().replace(/_/g, ' ').includes(wanted))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return { values: values.slice(0, FILTER_VALUE_LIMIT), more: values.length > FILTER_VALUE_LIMIT };
}
