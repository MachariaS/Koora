// ── Calculated fields (D1.5) ─────────────────────────────────────────────────
// Saving, checking and trying out formulas. Reading their values in a card is
// the metric engine's job (metrics.ts); the language itself is expressions.ts.

import { prisma } from '@koora/db';
import { SENSITIVE_LABELS, customKeyFor, sensitiveCategoryOf } from '@koora/db/src/customFields';
import { ExpressionError, renameFields, type CompiledExpression } from './expressions';
import {
  STORED_FORMULA_LENGTH,
  calculatedFieldKey,
  calculatedMetricField,
  compileFormula,
  delegateFor,
  getMetricFields,
  isKnownModel,
  modelLabelFor,
  readValue,
  scopeWhere,
  type FieldValueType,
  type MetricFieldRegistry,
  type MetricModel,
  type Row,
} from './metrics';

export class CalculatedFieldError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export const MAX_CALCULATED_FIELDS = 100;
const SAMPLE_ROWS = 8;

export interface CalculatedFieldInput {
  entity: string;
  label: string;
  description?: string | null;
  /** As typed, with field labels or keys in square brackets. */
  formula: string;
}

export interface CalculatedFieldView {
  id: string;
  entity: string;
  dataset: string;
  /** Its key in the metric registry. */
  fieldKey: string;
  label: string;
  description: string | null;
  /** With field labels, for reading and editing. */
  formula: string;
  type: FieldValueType | null;
  /** Why it no longer works, e.g. a field it reads was removed. */
  problem?: string;
}

export interface FormulaPreview {
  type: FieldValueType;
  formula: string;
  restricted: boolean;
  /** The fields read, in the order of each sample's `inputs`. */
  inputs: string[];
  samples: Array<{ inputs: Array<string | number | null>; result: string | number | null }>;
}

/** The stored fields a formula for this dataset may use: key, label and type. */
export function formulaFields(entity: string, fields: MetricFieldRegistry) {
  return Object.entries(fields)
    .filter(([, f]) => f.model === entity && !f.calc && (f.column || f.attribute))
    .map(([key, f]) => ({ key, label: f.label, type: f.type }));
}

/** A stored formula with labels in place of keys. A label two fields share, or one with ] in it, stays a key. */
export function readableFormula(formula: string, entity: string, fields: MetricFieldRegistry): string {
  const usable = formulaFields(entity, fields);
  return renameFields(formula, (key) => {
    const label = usable.find((f) => f.key === key)?.label;
    if (!label || label.includes(']') || label !== label.trim()) return key;
    return usable.filter((f) => f.label.toLowerCase() === label.toLowerCase()).length > 1 ? key : label;
  });
}

/** Compiles a formula someone typed, or says what is wrong with it. */
export function checkFormula(entity: string, formula: string, fields: MetricFieldRegistry, maxLength?: number): CompiledExpression {
  if (!isKnownModel(entity, fields)) throw new CalculatedFieldError('That dataset does not exist.', 404);
  try {
    return compileFormula(formula, entity, fields, maxLength);
  } catch (err) {
    if (err instanceof ExpressionError) throw new CalculatedFieldError(err.message, 422);
    throw err;
  }
}

function cleanLabel(label: string): string {
  const clean = label.trim();
  if (!clean) throw new CalculatedFieldError('Give the field a name.', 422);
  if (/[[\]]/.test(clean)) throw new CalculatedFieldError('A field name cannot have square brackets in it.', 422);
  const sensitive = sensitiveCategoryOf(clean);
  if (sensitive) {
    throw new CalculatedFieldError(`Koora does not keep ${SENSITIVE_LABELS[sensitive]} data, so a field cannot be named for it.`, 422);
  }
  return clean;
}

function assertLabelFree(label: string, entity: string, fields: MetricFieldRegistry, ownKey?: string): void {
  const taken = Object.entries(fields).some(([key, f]) => key !== ownKey && f.model === entity && f.label.toLowerCase() === label.toLowerCase());
  if (taken) throw new CalculatedFieldError(`This dataset already has a field called "${label}".`, 409);
}

export async function listCalculatedFields(organisationId: string): Promise<CalculatedFieldView[]> {
  const [rows, fields] = await Promise.all([
    prisma.calculatedField.findMany({ where: { organisationId, archivedAt: null }, orderBy: { label: 'asc' } }),
    getMetricFields(organisationId),
  ]);
  return rows.map((r) => {
    const fieldKey = calculatedFieldKey(r.entity, r.key);
    let problem: string | undefined;
    if (!fields[fieldKey]) {
      problem = 'A field it uses is no longer there.';
      try {
        checkFormula(r.entity, r.formula, fields, STORED_FORMULA_LENGTH);
      } catch (err) {
        if (!(err instanceof CalculatedFieldError)) throw err;
        problem = err.message;
      }
    }
    return {
      id: r.id,
      entity: r.entity,
      dataset: isKnownModel(r.entity, fields) ? modelLabelFor(r.entity, fields) : 'Removed dataset',
      fieldKey,
      label: r.label,
      description: r.description,
      formula: readableFormula(r.formula, r.entity, fields),
      type: fields[fieldKey]?.type ?? null,
      ...(problem ? { problem } : {}),
    };
  });
}

function shown(v: unknown): string | number | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  return typeof v === 'number' ? v : String(v);
}

/** Runs a formula on a few of the organisation's records without saving it. For Owners and Admins. */
export async function previewFormula(organisationId: string, entity: string, formula: string): Promise<FormulaPreview> {
  const fields = await getMetricFields(organisationId);
  const compiled = checkFormula(entity, formula, fields);
  const model = entity as MetricModel;
  const field = calculatedMetricField('Preview', model, compiled, fields);
  const read = compiled.reads.map((key) => fields[key]!);
  const select: Record<string, true> = { id: true, attributes: true };
  for (const f of read) if (f.column) select[f.column] = true;
  const rows: Row[] = await delegateFor(model).findMany({
    where: scopeWhere(organisationId, model),
    select,
    orderBy: { id: 'desc' },
    take: SAMPLE_ROWS,
  });
  return {
    type: field.type,
    formula: readableFormula(compiled.stored, entity, fields),
    restricted: Boolean(field.restricted),
    inputs: read.map((f) => f.label),
    samples: rows.map((r) => ({ inputs: read.map((f) => shown(readValue(r, f))), result: shown(readValue(r, field)) })),
  };
}

export async function createCalculatedField(organisationId: string, createdByUserId: string, input: CalculatedFieldInput) {
  const label = cleanLabel(input.label);
  const fields = await getMetricFields(organisationId);
  const compiled = checkFormula(input.entity, input.formula, fields);
  assertLabelFree(label, input.entity, fields);
  const existing = await prisma.calculatedField.findMany({ where: { organisationId }, select: { entity: true, key: true, archivedAt: true } });
  if (existing.filter((f) => !f.archivedAt).length >= MAX_CALCULATED_FIELDS) {
    throw new CalculatedFieldError(`An organisation can have ${MAX_CALCULATED_FIELDS} calculated fields. Remove one first.`, 409);
  }
  // Removed fields keep their key, so putting one back never clashes.
  const taken = new Set(existing.filter((f) => f.entity === input.entity).map((f) => f.key));
  const base = customKeyFor(label);
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return prisma.calculatedField.create({
    data: {
      organisationId,
      createdByUserId,
      entity: input.entity,
      key,
      label,
      description: input.description?.trim() || null,
      formula: compiled.stored,
    },
  });
}

async function owned(organisationId: string, id: string, archived: boolean) {
  const row = await prisma.calculatedField.findFirst({ where: { id, organisationId, archivedAt: archived ? { not: null } : null } });
  if (!row) throw new CalculatedFieldError('That calculated field does not exist.', 404);
  return row;
}

/** Changes a field in place. Cards that use it follow, so its kind of value has to stay the same. */
export async function updateCalculatedField(
  organisationId: string,
  id: string,
  input: Pick<CalculatedFieldInput, 'label' | 'description' | 'formula'>,
) {
  const row = await owned(organisationId, id, false);
  const label = cleanLabel(input.label);
  const fields = await getMetricFields(organisationId);
  const ownKey = calculatedFieldKey(row.entity, row.key);
  const compiled = checkFormula(row.entity, input.formula, fields);
  assertLabelFree(label, row.entity, fields, ownKey);
  const before = fields[ownKey];
  const after = calculatedMetricField(label, row.entity as MetricModel, compiled, fields);
  if (before && before.type !== after.type) {
    const names: Record<FieldValueType, string> = { number: 'a number', date: 'a date', string: 'text', enum: 'text' };
    throw new CalculatedFieldError(
      `This field gives ${names[before.type]}, and cards may rely on that. Make a new field for a formula that gives ${names[after.type]}.`,
      409,
    );
  }
  const updated = await prisma.calculatedField.update({
    where: { id: row.id },
    data: { label, description: input.description?.trim() || null, formula: compiled.stored },
  });
  return { before: row, updated };
}

/** Takes a field out of use. Cards that use it say so until it is put back. */
export async function removeCalculatedField(organisationId: string, id: string) {
  const row = await owned(organisationId, id, false);
  return prisma.calculatedField.update({ where: { id: row.id }, data: { archivedAt: new Date() } });
}

export async function restoreCalculatedField(organisationId: string, id: string) {
  const row = await owned(organisationId, id, true);
  assertLabelFree(row.label, row.entity, await getMetricFields(organisationId));
  return prisma.calculatedField.update({ where: { id: row.id }, data: { archivedAt: null } });
}
