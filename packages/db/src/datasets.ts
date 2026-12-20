// Custom datasets (F3.2): non-person data such as clinic visits by month.
//
// A dataset's key is "ds_" plus lower snake case. Its columns are
// FieldDefinition rows whose entity is that key, and its rows are DatasetRow
// records with their values in `attributes`.
//
// No Prisma import here, so client code can use these helpers through
// '@koora/db/src/datasets'.

import type { ColumnCleanup, ColumnCleanupFindings, RowCleanup, RowCleanupFindings } from './cleanup';

export const DATASET_PREFIX = 'ds_';
export const DATASET_GRAINS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type DatasetGrain = (typeof DATASET_GRAINS)[number];
/** Most columns a dataset keeps. */
export const MAX_DATASET_COLUMNS = 100;
/** Most rows one import adds to a dataset. */
export const MAX_DATASET_IMPORT_ROWS = 50_000;

const DATASET_KEY = /^ds_[a-z][a-z0-9_]{0,39}$/;

export function isDatasetKey(key: unknown): key is `ds_${string}` {
  return typeof key === 'string' && DATASET_KEY.test(key);
}

export function isDatasetGrain(v: unknown): v is DatasetGrain {
  return typeof v === 'string' && (DATASET_GRAINS as readonly string[]).includes(v);
}

/** "Clinic visits (2026)" → "ds_clinic_visits_2026". Always a valid key. */
export function datasetKeyFor(name: string): `ds_${string}` {
  let slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\.(csv|xlsx)$/, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (!slug) slug = 'dataset';
  if (!/^[a-z]/.test(slug)) slug = `d_${slug}`.slice(0, 40);
  return `${DATASET_PREFIX}${slug}`;
}

/** "clinic_visits_2026.csv" → "Clinic visits 2026". */
export function datasetNameFor(fileName: string): string {
  const words = fileName
    .replace(/\.(csv|xlsx)$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!words) return 'Dataset';
  return (words[0]!.toUpperCase() + words.slice(1)).slice(0, 80);
}

// ── Periods ──────────────────────────────────────────────────────────────────
// Time columns in summary data are often months ("2026-01", "Jan 2026") or
// quarters ("2026-Q1") rather than full dates. Each becomes the UTC start of
// its period.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The start of the period a cell names, or null when it is not a date. */
export function parsePeriod(raw: unknown): Date | null {
  if (raw == null) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const s = String(raw).trim();
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})$/)) || (m = s.match(/^(\d{4})\/(\d{1,2})$/))) {
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? new Date(Date.UTC(Number(m[1]), month - 1, 1)) : null;
  }
  if ((m = s.match(/^(\d{4})[- ]?Q([1-4])$/i)) || (m = s.match(/^Q([1-4])[- ](\d{4})$/i))) {
    const [year, q] = /^Q/i.test(s) ? [Number(m[2]), Number(m[1])] : [Number(m[1]), Number(m[2])];
    return new Date(Date.UTC(year, (q - 1) * 3, 1));
  }
  if ((m = s.match(/^([A-Za-z]{3,9})[\s\-']+(\d{2}|\d{4})$/))) {
    const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    if (month < 0) return null;
    const year = m[2]!.length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    return new Date(Date.UTC(year, month, 1));
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (/^\d{4}-\d{1,2}-\d{1,2}[T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?$/.test(s) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** The label of the period a date falls in: "2026-03-02", "2026-03", "2026-Q1", "2026". */
export function periodLabel(date: Date, grain: DatasetGrain): string {
  const y = date.getUTCFullYear();
  const mo = date.getUTCMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (grain) {
    case 'year':
      return String(y);
    case 'quarter':
      return `${y}-Q${Math.floor(mo / 3) + 1}`;
    case 'month':
      return `${y}-${pad(mo + 1)}`;
    case 'week': {
      // Weeks start on Monday and are named by that day.
      const d = new Date(Date.UTC(y, mo, date.getUTCDate()));
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      return d.toISOString().slice(0, 10);
    }
    default:
      return date.toISOString().slice(0, 10);
  }
}

/** The coarsest grain every date sits on the start of: year, quarter, month, week or day. */
export function inferGrain(dates: Date[]): DatasetGrain {
  if (dates.length === 0) return 'month';
  const all = (test: (d: Date) => boolean) => dates.every(test);
  const firstOfMonth = (d: Date) => d.getUTCDate() === 1 && d.getUTCHours() === 0;
  if (all((d) => firstOfMonth(d) && d.getUTCMonth() === 0) && new Set(dates.map((d) => d.getUTCFullYear())).size > 1) return 'year';
  if (all((d) => firstOfMonth(d) && d.getUTCMonth() % 3 === 0) && new Set(dates.map((d) => d.getUTCMonth())).size > 1) return 'quarter';
  if (all(firstOfMonth)) return 'month';
  const days = [...new Set(dates.map((d) => Math.floor(d.getTime() / 86_400_000)))].sort((a, b) => a - b);
  const gaps = days.slice(1).map((d, i) => d - days[i]!);
  if (gaps.length > 0 && gaps.every((g) => g % 7 === 0)) return 'week';
  return 'day';
}

// ── Import drafts ────────────────────────────────────────────────────────────
// parseImport stores a draft in ImportRun.metadata.datasetDraft; the mapping
// screen shows it, and the user's edited copy is saved as metadata.datasetTarget.

export interface DatasetDraftColumn {
  sourceField: string;
  key: string;
  label: string;
  /** string, number, date or enum */
  type: string;
  /** health, religion or biometric: the column cannot be imported. */
  sensitiveCategory: string | null;
  /** A shared dimension the column likely carries (F3.3). */
  dimension?: string | null;
  /** Clean-up rules worth offering for it (D3.4). */
  cleanup?: ColumnCleanupFindings;
}

/** A field of a dataset the organisation has that this file seems to match (D3.4). */
export interface DatasetDraftLink {
  sourceField: string;
  fieldKey: string;
  fieldLabel: string;
  dataset: string;
  /** Share of the matching side's records that found one on the other. */
  matchPercent: number;
}

export interface DatasetDraft {
  name: string;
  description: string | null;
  /** The source column that says when each row happened. */
  timeColumn: string | null;
  grain: DatasetGrain;
  columns: DatasetDraftColumn[];
  aiSuggested: boolean;
  /** Clean-up rules for whole rows (D3.4). */
  rowCleanup?: RowCleanupFindings;
  links?: DatasetDraftLink[];
}

export interface DatasetTarget {
  datasetId: string;
  columns: Array<{ sourceField: string; key: string; label: string; type: string; cleanup?: ColumnCleanup }>;
  rowCleanup?: RowCleanup;
  /** Links to make once the rows are in, and who asked for them (D3.4). */
  links?: Array<{ key: string; fieldKey: string }>;
  confirmedByUserId?: string;
}
