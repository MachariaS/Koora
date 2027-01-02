// ── Finding records (D3.4) ───────────────────────────────────────────────────
// Answers "which records are missing hire dates?". The AI may turn the question
// into a RecordQuery, from field names alone; the records are found here and
// shown to the person who asked. They hold names, so they never go to the AI.

import { isDatasetKey, prisma } from '@koora/db';
import { z } from 'zod';
import {
  ATTRIBUTE_ROW_LIMIT,
  delegateFor,
  isKnownModel,
  matchesFilter,
  metricFilterSchema,
  modelLabelFor,
  readValue,
  scopeWhere,
  validateFilterValue,
  type CoreModel,
  type MetricField,
  type MetricFieldRegistry,
  type MetricFilter,
  type MetricModel,
  type MetricOperator,
  type Row,
} from './metrics';

/** Most records listed for one question; the total covers all of them. */
export const RECORD_LIMIT = 100;

export const recordQuerySchema = z
  .object({
    entity: z.string().min(1).max(60),
    match: z.enum(['all', 'any']).default('all'),
    conditions: z.array(metricFilterSchema).max(8).default([]),
    /** Keep only records that share this field's value with another record. */
    duplicatesOf: z.string().max(200).nullish(),
  })
  .refine((q) => q.conditions.length > 0 || q.duplicatesOf, 'A question needs at least one condition.');
export type RecordQuery = z.infer<typeof recordQuerySchema>;

export class RecordQueryError extends Error {}

export interface FoundRecord {
  id: string;
  label: string;
  detail: string;
}

export interface FoundRecords {
  dataset: string;
  /** The question as it was understood, in words. */
  understood: string;
  checked: number;
  total: number;
  rows: FoundRecord[];
}

/** Columns that can be checked for gaps but are not measured or grouped by in a card. */
const EXTRA: Record<CoreModel, Array<[column: string, label: string]>> = {
  employee: [['fullName', 'Full name'], ['email', 'Email'], ['externalId', 'Employee ID'], ['jobTitle', 'Job title'], ['managerId', 'Manager']],
  pipelineRole: [['title', 'Role title'], ['externalId', 'Role ID']],
  application: [['candidateName', 'Candidate name'], ['candidateEmail', 'Candidate email'], ['externalId', 'Application ID']],
  offer: [],
};

/** The fields of a dataset a record can be found by. Pass a registry without the fields the caller may not use. */
export function recordFields(entity: string, fields: MetricFieldRegistry): MetricFieldRegistry {
  const extra = (EXTRA[entity as CoreModel] ?? []).map(([column, label]): [string, MetricField] => [
    `${entity}.${column}`,
    { label, model: entity as MetricModel, column, type: 'string', aggregations: [], groupable: false, filterable: true },
  ]);
  // A field that depends on the other records (F5) has no answer for one record on its own.
  const own = Object.entries(fields).filter(([, f]) => f.model === entity && !f.related && !f.calc?.prepare && (f.column || f.attribute || f.calc));
  return { ...Object.fromEntries(extra), ...Object.fromEntries(own) };
}

const isText = (f: MetricField) => f.type === 'string' || f.type === 'enum';
const fold = (v: unknown) => String(v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function isMissing(row: Row, field: MetricField): boolean {
  const v = readValue(row, field);
  return v == null || (typeof v === 'string' && !v.trim());
}

/** Like a card's filter, but text matches in any capitals and an empty text counts as missing. */
function meets(row: Row, c: MetricFilter, fields: MetricFieldRegistry): boolean {
  const field = fields[c.field]!;
  const missing = isMissing(row, field);
  if (c.operator === 'is_null') return missing;
  if (missing) return false;
  if (c.operator === 'is_not_null') return true;
  if (isText(field) && ['equals', 'in', 'not_equals', 'not_in'].includes(c.operator)) {
    const same = [c.value].flat().map(fold).includes(fold(readValue(row, field)));
    return c.operator === 'equals' || c.operator === 'in' ? same : !same;
  }
  return matchesFilter(row, c, fields);
}

const WORDS: Record<MetricOperator, string> = {
  equals: 'is',
  not_equals: 'is not',
  in: 'is one of',
  not_in: 'is not one of',
  contains: 'contains',
  greater_than: 'is more than',
  less_than: 'is less than',
  between: 'is between',
  is_null: 'is empty',
  is_not_null: 'is filled in',
};

function inWords(c: MetricFilter, field: MetricField): string {
  const words = field.type === 'date' ? { ...WORDS, greater_than: 'is after', less_than: 'is before' } : WORDS;
  if (c.operator === 'is_null' || c.operator === 'is_not_null') return `${field.label} ${words[c.operator]}`;
  return `${field.label} ${words[c.operator]} ${[c.value].flat().join(c.operator === 'between' ? ' and ' : ', ')}`;
}

/** Checks a query against the fields it may use. Throws what is wrong, in words. */
export function checkRecordQuery(query: RecordQuery, all: MetricFieldRegistry): MetricFieldRegistry {
  if (!isKnownModel(query.entity, all)) throw new RecordQueryError(`There is no dataset "${query.entity}".`);
  const fields = recordFields(query.entity, all);
  for (const c of query.conditions) {
    const field = fields[c.field];
    if (!field) throw new RecordQueryError(`"${c.field}" is not a field of ${query.entity}.`);
    if (c.operator === 'is_null' || c.operator === 'is_not_null') continue;
    const values = [c.value].flat();
    if (!values.length || values.some((v) => v === undefined || v === '')) throw new RecordQueryError(`The condition on ${c.field} needs a value.`);
    if (['equals', 'not_equals', 'contains', 'greater_than', 'less_than'].includes(c.operator) && Array.isArray(c.value)) {
      throw new RecordQueryError(`${c.operator} on ${c.field} takes one value.`);
    }
    if (field.type === 'date' && values.some((v) => Number.isNaN(new Date(String(v)).getTime()))) {
      throw new RecordQueryError(`${c.field} is a date, written as YYYY-MM-DD.`);
    }
    if (field.type === 'number' && values.some((v) => !Number.isFinite(Number(v)))) throw new RecordQueryError(`${c.field} is a number.`);
    const problem = validateFilterValue(c, field);
    if (problem) throw new RecordQueryError(problem);
  }
  if (query.duplicatesOf && !fields[query.duplicatesOf]) throw new RecordQueryError(`"${query.duplicatesOf}" is not a field of ${query.entity}.`);
  return fields;
}

async function loadRecords(organisationId: string, entity: MetricModel, wanted: MetricField[], fields: MetricFieldRegistry, ids?: readonly string[]): Promise<Row[]> {
  const select: Record<string, unknown> = { id: true, attributes: true };
  for (const f of wanted) {
    if (f.column) select[f.column] = true;
    for (const key of f.calc?.reads ?? []) if (fields[key]?.column) select[fields[key]!.column!] = true;
  }
  if (entity === 'employee') Object.assign(select, { fullName: true, dataSource: { select: { name: true } } });
  if (entity === 'pipelineRole') select.title = true;
  if (entity === 'application') select.candidateName = true;
  if (entity === 'offer') select.application = { select: { candidateName: true } };
  const where = { ...scopeWhere(organisationId, entity), ...(ids ? { id: { in: [...ids] } } : {}) };
  const rows: Row[] = await delegateFor(entity).findMany({ where, select, take: ATTRIBUTE_ROW_LIMIT + 1 });
  if (rows.length > ATTRIBUTE_ROW_LIMIT) {
    throw new RecordQueryError(`${modelLabelFor(entity, fields)} has more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString()} records, which is too many to check at once.`);
  }
  return rows;
}

function shown(row: Row, field: MetricField): string {
  if (isMissing(row, field)) return 'empty';
  const v = readValue(row, field);
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 80);
}

/** Records as a reader sees them: whose each is, then what the fields in `keys` say. */
function present(entity: MetricModel, rows: Row[], keys: string[], fields: MetricFieldRegistry): FoundRecord[] {
  // A dataset's rows have no name, so the first few of their values stand in for one.
  const describing = isDatasetKey(entity) ? Object.entries(fields).filter(([k, f]) => !f.calc && !keys.includes(k)).slice(0, 3) : [];
  const label = (r: Row, i: number): string =>
    (isDatasetKey(entity)
      ? describing.filter(([, f]) => !isMissing(r, f)).map(([, f]) => shown(r, f)).join(' · ')
      : (r.fullName ?? r.title ?? r.candidateName ?? r.application?.candidateName)) || `Record ${i + 1}`;
  return rows.slice(0, RECORD_LIMIT).map((r, i) => ({
    id: r.id,
    label: label(r, i),
    detail: [
      // A manager is stored as a record id, which says nothing to a reader.
      ...keys.map((k) => `${fields[k]!.label}: ${k === 'employee.managerId' && !isMissing(r, fields[k]!) ? 'set' : shown(r, fields[k]!)}`),
      ...(r.dataSource?.name ? [`from ${r.dataSource.name}`] : []),
    ].join(' · '),
  }));
}

/** These records of an organisation, in this order, with what the fields in `keys` say. Ones that are gone are left out. */
export async function recordsById(organisationId: string, entity: MetricModel, ids: readonly string[], keys: readonly string[], all: MetricFieldRegistry): Promise<FoundRecord[]> {
  const fields = recordFields(entity, all);
  const known = keys.filter((k) => fields[k]);
  const first = ids.slice(0, RECORD_LIMIT);
  const rows = new Map((await loadRecords(organisationId, entity, known.map((k) => fields[k]!), all, first)).map((r) => [String(r.id), r]));
  return present(entity, first.flatMap((id) => rows.get(id) ?? []), known, fields);
}

/** The organisation's records that fit a query. `all` must leave out fields the caller may not see. */
export async function findRecords(organisationId: string, query: RecordQuery, all: MetricFieldRegistry): Promise<FoundRecords> {
  const fields = checkRecordQuery(query, all);
  const entity = query.entity as MetricModel;
  const keys = [...new Set([...query.conditions.map((c) => c.field), ...(query.duplicatesOf ? [query.duplicatesOf] : [])])];
  const loaded = await loadRecords(organisationId, entity, keys.map((k) => fields[k]!), all);

  let found = query.conditions.length
    ? loaded.filter((r) => query.conditions[query.match === 'any' ? 'some' : 'every']((c) => meets(r, c, fields)))
    : loaded;
  const repeated = query.duplicatesOf ? fields[query.duplicatesOf]! : null;
  if (repeated) {
    const counts = new Map<string, number>();
    const value = (r: Row) => (isMissing(r, repeated) ? null : fold(shown(r, repeated)));
    for (const r of found) {
      const v = value(r);
      if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    found = found
      .filter((r) => (counts.get(value(r) ?? '') ?? 0) > 1)
      .sort((a, b) => value(a)!.localeCompare(value(b)!));
  }

  const joined = query.conditions.map((c) => inWords(c, fields[c.field]!)).join(query.match === 'any' ? ' or ' : ' and ');
  const dataset = modelLabelFor(entity, all);
  return {
    dataset,
    understood: `${dataset}${joined ? ` where ${joined}` : ''}${repeated ? `${joined ? ',' : ''} with the same ${repeated.label} as another record` : ''}`,
    checked: loaded.length,
    total: found.length,
    rows: present(entity, found, keys, fields),
  };
}

export interface FieldGap {
  field: string;
  label: string;
  missing: number;
}

/** How many of a dataset's records have each field empty. Counts only, so the AI may see it. */
export async function countMissing(organisationId: string, entity: string, all: MetricFieldRegistry): Promise<{ dataset: string; records: number; gaps: FieldGap[] }> {
  if (!isKnownModel(entity, all)) throw new RecordQueryError(`There is no dataset "${entity}".`);
  const fields = recordFields(entity, all);
  const own = Object.entries(fields).filter(([, f]) => !f.calc);
  const rows = await loadRecords(organisationId, entity as MetricModel, own.map(([, f]) => f), all);
  const gaps = own
    .map(([field, f]) => ({ field, label: f.label, missing: rows.filter((r) => isMissing(r, f)).length }))
    .filter((g) => g.missing > 0)
    .sort((a, b) => b.missing - a.missing);
  return { dataset: modelLabelFor(entity as MetricModel, all), records: rows.length, gaps };
}
