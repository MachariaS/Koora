// Custom fields on core records (F3.1).
//
// A custom field is a value kept in the `attributes` JSON of an Employee,
// PipelineRole, Application or Offer, described by a FieldDefinition row. An
// import column that matches no core field becomes one: its FieldMapping holds
// canonicalField "custom:<key>" plus a proposed label and type.
//
// The pure helpers here have no Prisma import, so client code can use them
// through '@koora/db/src/customFields'.

import type { PrismaClient } from '@prisma/client';
import { parsePeriod } from './datasets';

export const CUSTOM_ENTITIES = ['employee', 'pipelineRole', 'application', 'offer'] as const;
export type CustomEntity = (typeof CUSTOM_ENTITIES)[number];
/** A core record type, or a custom dataset's key (F3.2). */
export type FieldEntity = CustomEntity | `ds_${string}`;

export const CUSTOM_FIELD_TYPES = ['string', 'number', 'date', 'enum'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export const CUSTOM_PREFIX = 'custom:';
/** Most distinct values an enum field keeps; past this it is treated as text. */
export const MAX_ENUM_VALUES = 50;
export const MAX_CUSTOM_FIELDS_PER_ENTITY = 100;

const KEY_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

export function isCustomMapping(canonicalField: string | null | undefined): boolean {
  return Boolean(canonicalField?.startsWith(CUSTOM_PREFIX));
}

export function customKeyOf(canonicalField: string): string | null {
  if (!isCustomMapping(canonicalField)) return null;
  const key = canonicalField.slice(CUSTOM_PREFIX.length);
  return KEY_PATTERN.test(key) ? key : null;
}

export function isValidCustomKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

/** "Shirt Size (EU)" → "shirt_size_eu". Always a valid key. */
export function customKeyFor(name: string): string {
  let key = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  if (!key) key = 'field';
  if (!/^[a-z]/.test(key)) key = `f_${key}`.slice(0, 48);
  return key;
}

/** "shirt_size" or "shirtSize" → "Shirt size". */
export function customLabelFor(name: string): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!words) return 'Custom field';
  return (words[0]!.toUpperCase() + words.slice(1)).slice(0, 80);
}

// ── Sensitive categories (build principle 9) ─────────────────────────────────
// Health, religion and biometric data are blocked at mapping time. The check
// is on the column name or label, word by word, so "Department" never matches
// "dept" lists and "Medical aid" does.

const SENSITIVE_TERMS: Record<'health' | 'religion' | 'biometric', string[]> = {
  health: [
    'health', 'medical', 'medication', 'disability', 'disabled', 'diagnosis', 'illness', 'sickness',
    'disease', 'hiv', 'aids status', 'allergy', 'allergies', 'blood type', 'blood group', 'pregnant',
    'pregnancy', 'vaccination', 'vaccinated', 'covid status', 'mental health', 'chronic condition',
    'medical condition', 'health condition',
  ],
  religion: ['religion', 'religious', 'faith', 'church', 'mosque', 'temple', 'denomination', 'worship'],
  biometric: [
    'biometric', 'biometrics', 'fingerprint', 'fingerprints', 'face id', 'facial', 'retina', 'iris',
    'voiceprint', 'palm print', 'thumbprint',
  ],
};

export type SensitiveCategory = keyof typeof SENSITIVE_TERMS;
export const SENSITIVE_CATEGORIES = Object.keys(SENSITIVE_TERMS) as SensitiveCategory[];

function words(text: string): string {
  return ` ${text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

/** The sensitive category a column name or label belongs to, or null. */
export function sensitiveCategoryOf(...texts: Array<string | null | undefined>): SensitiveCategory | null {
  for (const text of texts) {
    if (!text) continue;
    const w = words(text);
    for (const category of SENSITIVE_CATEGORIES) {
      if (SENSITIVE_TERMS[category].some((term) => w.includes(` ${term} `))) return category;
    }
  }
  return null;
}

export const SENSITIVE_LABELS: Record<SensitiveCategory, string> = {
  health: 'health',
  religion: 'religion',
  biometric: 'biometric',
};

// ── Types and values ─────────────────────────────────────────────────────────

// A currency code before an amount ("KES 1,500", "USD1500"), but not the letters of an ID such as "APP-0001" (K2).
const CURRENCY_CODE = /^[A-Z]{3}(?=[\s\d.])\s?/;

const DATE_LIKE = /^\d{4}-\d{1,2}-\d{1,2}([T ][\d:.]+Z?)?$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/;

/** Best guess at a column's type from a few sample values. */
export function inferCustomType(samples: Array<string | number | null | undefined>): CustomFieldType {
  const values = samples.map((v) => (v == null ? '' : String(v).trim())).filter(Boolean);
  if (values.length === 0) return 'string';
  // Real sheets have the odd bad cell: two thirds of the samples decide.
  const most = (test: (v: string) => boolean) => values.filter(test).length >= Math.ceil((values.length * 2) / 3);
  if (most((v) => /^-?[\d,]*\.?\d+$/.test(v.replace(CURRENCY_CODE, '')))) return 'number';
  if (most((v) => (DATE_LIKE.test(v) && !Number.isNaN(new Date(v).getTime())) || parsePeriod(v) !== null)) return 'date';
  return 'string';
}

export function isCustomFieldType(v: unknown): v is CustomFieldType {
  return typeof v === 'string' && (CUSTOM_FIELD_TYPES as readonly string[]).includes(v);
}

/**
 * Turns a raw cell into the value stored in `attributes`: numbers as numbers,
 * dates as ISO strings, text trimmed. Returns undefined for empty or
 * unreadable cells, so one bad value never fails the row.
 */
export function coerceCustomValue(raw: unknown, type: CustomFieldType): string | number | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'string' && raw.trim() === '') return undefined;
  switch (type) {
    case 'number': {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
      const n = Number(String(raw).replace(CURRENCY_CODE, '').replace(/,/g, '').trim());
      return Number.isFinite(n) ? n : undefined;
    }
    case 'date': {
      // Months and quarters ("2026-01", "Jan 2026", "2026-Q1") become the start of the period.
      const d = parsePeriod(raw) ?? (raw instanceof Date ? raw : new Date(String(raw)));
      return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
    }
    default: {
      const s = String(raw).trim();
      return s ? s.slice(0, 500) : undefined;
    }
  }
}

// ── Import support ───────────────────────────────────────────────────────────

export interface CustomColumn {
  sourceField: string;
  key: string;
  label: string;
  type: CustomFieldType;
  allowedValues: string[];
}

interface MappingLike {
  sourceField: string;
  canonicalField: string;
  customLabel: string | null;
  customType: string | null;
  sensitiveCategory: string | null;
}

/**
 * Makes sure every custom mapping of a source has a FieldDefinition and
 * returns the columns to read. An existing definition keeps its label and type,
 * so a later import never changes what a metric already measures. Sensitive
 * columns are left out even if a mapping somehow names them.
 */
export async function ensureFieldDefinitions(
  prisma: PrismaClient,
  params: {
    organisationId: string;
    entity: FieldEntity;
    dataSourceId: string;
    mappings: MappingLike[];
    source?: 'import' | 'connector';
  },
): Promise<CustomColumn[]> {
  const { organisationId, entity, dataSourceId, mappings } = params;
  const wanted = mappings.flatMap((m) => {
    const key = customKeyOf(m.canonicalField);
    if (!key || m.sensitiveCategory || sensitiveCategoryOf(m.sourceField, m.customLabel)) return [];
    return [{ sourceField: m.sourceField, key, label: m.customLabel?.trim() || customLabelFor(m.sourceField), type: isCustomFieldType(m.customType) ? m.customType : ('string' as const) }];
  });
  if (wanted.length === 0) return [];

  const existing = await prisma.fieldDefinition.findMany({ where: { organisationId, entity } });
  const byKey = new Map(existing.map((d) => [d.key, d]));
  let room = MAX_CUSTOM_FIELDS_PER_ENTITY - existing.length;

  const columns: CustomColumn[] = [];
  for (const w of wanted) {
    let def = byKey.get(w.key);
    if (!def) {
      if (room <= 0) continue;
      def = await prisma.fieldDefinition.upsert({
        where: { organisationId_entity_key: { organisationId, entity, key: w.key } },
        create: { organisationId, entity, key: w.key, label: w.label, type: w.type, source: params.source ?? 'import', dataSourceId },
        update: {},
      });
      byKey.set(w.key, def);
      room -= 1;
    }
    columns.push({
      sourceField: w.sourceField,
      key: def.key,
      label: def.label,
      type: isCustomFieldType(def.type) ? def.type : 'string',
      allowedValues: def.allowedValues,
    });
  }
  return columns;
}

/** The `attributes` object for one row, or undefined when it has no custom values. */
export function buildAttributes(
  row: Record<string, unknown>,
  columns: CustomColumn[],
): Record<string, string | number> | undefined {
  const out: Record<string, string | number> = {};
  for (const c of columns) {
    const v = coerceCustomValue(row[c.sourceField], c.type);
    if (v !== undefined) out[c.key] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Adds the distinct values seen in an import to each enum field's allowed
 * values, up to MAX_ENUM_VALUES, so filters can offer them as choices.
 */
export async function recordEnumValues(
  prisma: PrismaClient,
  organisationId: string,
  entity: FieldEntity,
  columns: CustomColumn[],
  rows: Array<Record<string, string | number> | undefined>,
): Promise<void> {
  for (const c of columns) {
    if (c.type !== 'enum') continue;
    const seen = new Set(c.allowedValues);
    for (const r of rows) {
      const v = r?.[c.key];
      if (typeof v === 'string' && seen.size < MAX_ENUM_VALUES) seen.add(v);
    }
    if (seen.size === c.allowedValues.length) continue;
    await prisma.fieldDefinition.update({
      where: { organisationId_entity_key: { organisationId, entity, key: c.key } },
      data: { allowedValues: [...seen].sort() },
    });
  }
}
