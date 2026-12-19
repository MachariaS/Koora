// Reading employment type and status from other systems. Every import path
// (file uploads, Google Sheets, Airtable, BambooHR) uses this one reader, so
// "Full-time", "FULL TIME" and "FT" mean the same wherever they come from. A
// value it does not know is never guessed: the field stays empty and the value
// is kept as unread, so the Data quality page can show exactly what to fix.

import type { EmployeeStatus, EmploymentType, PrismaClient } from '@prisma/client';
import { dimensionValueKey } from './dimensions';

const EMPLOYMENT_TYPE_ALIASES: Record<string, EmploymentType> = {
  ft: 'FULL_TIME',
  fte: 'FULL_TIME',
  permanent: 'FULL_TIME',
  pt: 'PART_TIME',
  contractor: 'CONTRACTOR',
  freelance: 'CONTRACTOR',
  freelancer: 'CONTRACTOR',
  consultant: 'CONTRACTOR',
  trainee: 'INTERN',
};

const STATUS_ALIASES: Record<string, EmployeeStatus> = {
  active: 'ACTIVE',
  current: 'ACTIVE',
  employed: 'ACTIVE',
  inactive: 'INACTIVE',
  terminated: 'INACTIVE',
  resigned: 'INACTIVE',
  retired: 'INACTIVE',
  dismissed: 'INACTIVE',
  left: 'INACTIVE',
  leaver: 'INACTIVE',
  former: 'INACTIVE',
  'former employee': 'INACTIVE',
  exited: 'INACTIVE',
};

/** The employment type a value means, ignoring case, spaces, hyphens and underscores. Null when unknown. */
export function toEmploymentType(value: string | null | undefined): EmploymentType | null {
  const key = dimensionValueKey(value ?? '');
  if (!key || /\b(not|non)\b/.test(key)) return null;
  const joined = key.replace(/ /g, '');
  if (joined.startsWith('fulltime')) return 'FULL_TIME';
  if (joined.startsWith('parttime')) return 'PART_TIME';
  if (/\bintern(s|ship)?\b/.test(key)) return 'INTERN';
  if (EMPLOYMENT_TYPE_ALIASES[key]) return EMPLOYMENT_TYPE_ALIASES[key];
  if (/\bcontract(or|ors|ual)?\b/.test(key) && !key.includes('permanent')) return 'CONTRACTOR';
  return null;
}

/** The status a value means, by the same rules. Any kind of leave is on leave. Null when unknown. */
export function toEmployeeStatus(value: string | null | undefined): EmployeeStatus | null {
  const key = dimensionValueKey(value ?? '');
  if (!key || /\b(not|non)\b/.test(key)) return null;
  if (STATUS_ALIASES[key]) return STATUS_ALIASES[key];
  // "Returned from leave" is not on leave.
  if (/\b(from|after|before|back|no)\b/.test(key)) return null;
  return /^(\w+ ){0,3}leave$/.test(key) ? 'ON_LEAVE' : null;
}

// ── Values that could not be read ─────────────────────────────────────────────

export const READ_FIELDS = ['employmentType', 'status'] as const;
export type ReadField = (typeof READ_FIELDS)[number];
/** Values Koora does not know by itself, by field, as written at the source. */
export type UnreadValues = Partial<Record<ReadField, string>>;

const MAX_UNREAD_LENGTH = 60;

/** The form of a value used for matching an organisation's own meanings. */
export function readValueKey(value: string): string {
  return dimensionValueKey(value) || value.trim().toLowerCase();
}

/**
 * What an organisation says its own values mean, e.g. "Zero hours" is part-time.
 * Set on the Data quality page, kept in DimensionAlias under the field's name,
 * and used for every source. Koora's own readings always come first.
 */
export interface ValueMeanings {
  employmentType: Map<string, EmploymentType>;
  status: Map<string, EmployeeStatus>;
}

/** The values each field can have. */
export const FIELD_VALUES = {
  employmentType: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'INTERN'],
  status: ['ACTIVE', 'INACTIVE', 'ON_LEAVE'],
} as const satisfies { employmentType: readonly EmploymentType[]; status: readonly EmployeeStatus[] };

export function meaningsFrom(aliases: Array<{ dimension: string; aliasKey: string; canonical: string }>): ValueMeanings {
  const out: ValueMeanings = { employmentType: new Map(), status: new Map() };
  for (const a of aliases) {
    const type = FIELD_VALUES.employmentType.find((v) => v === a.canonical);
    const status = FIELD_VALUES.status.find((v) => v === a.canonical);
    if (a.dimension === 'employmentType' && type) out.employmentType.set(a.aliasKey, type);
    if (a.dimension === 'status' && status) out.status.set(a.aliasKey, status);
  }
  return out;
}

export async function valueMeaningsFor(prisma: PrismaClient, organisationId: string): Promise<ValueMeanings> {
  return meaningsFrom(
    await prisma.dimensionAlias.findMany({
      where: { organisationId, dimension: { in: [...READ_FIELDS] } },
      select: { dimension: true, aliasKey: true, canonical: true },
    }),
  );
}

/**
 * Reads a row's employment type and status together. `unread` holds the values
 * Koora does not know by itself, including those the organisation has given a
 * meaning, so a meaning can be changed or removed without syncing again.
 */
export function readEmployeeValues(
  raw: Partial<Record<ReadField, unknown>>,
  meanings?: ValueMeanings,
): {
  employmentType: EmploymentType | null;
  status: EmployeeStatus | null;
  unread: UnreadValues;
} {
  // A dash or similar on its own means blank.
  const text = (v: unknown) => {
    const s = v == null ? '' : String(v).trim();
    return /[\p{L}\p{N}]/u.test(s) ? s : '';
  };
  const type = text(raw.employmentType);
  const state = text(raw.status);
  let employmentType = toEmploymentType(type);
  let status = toEmployeeStatus(state);
  const unread: UnreadValues = {};
  if (type && !employmentType) {
    unread.employmentType = type.slice(0, MAX_UNREAD_LENGTH);
    employmentType = meanings?.employmentType.get(readValueKey(unread.employmentType)) ?? null;
  }
  if (state && !status) {
    unread.status = state.slice(0, MAX_UNREAD_LENGTH);
    status = meanings?.status.get(readValueKey(unread.status)) ?? null;
  }
  return { employmentType, status, unread };
}

type JsonObject = Record<string, unknown>;
const asObject = (v: unknown): JsonObject => (v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : {});

/** The unread values kept on a person's metadata. */
export function unreadValuesOf(metadata: unknown): UnreadValues {
  const kept = asObject(asObject(metadata).unreadValues);
  const out: UnreadValues = {};
  for (const f of READ_FIELDS) if (typeof kept[f] === 'string') out[f] = kept[f] as string;
  return out;
}

/** A person's metadata with its unread values replaced, or undefined when nothing changes. */
export function withUnreadValues(metadata: unknown, unread: UnreadValues): JsonObject | undefined {
  const before = unreadValuesOf(metadata);
  if (READ_FIELDS.every((f) => before[f] === unread[f])) return undefined;
  const { unreadValues: _old, ...rest } = asObject(metadata);
  return Object.keys(unread).length ? { ...rest, unreadValues: unread } : rest;
}
