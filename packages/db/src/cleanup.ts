// Clean-up rules for a dataset import (D3.4).
//
// Real files write "no value" as N/A, spell one clinic three ways, put
// currency signs in number columns and end with a Total row. parseImport finds
// these and proposes a rule for each; the person chooses
// which to keep on the mapping page, and the import applies them to the whole
// file. The file itself is never changed. These are fixed rules, not AI, so
// the same file always gives the same numbers and no values leave Koora.
//
// No Prisma import here, so client code can use '@koora/db/src/cleanup'.

import { parsePeriod } from './datasets';

/** The rules kept for one column. */
export interface ColumnCleanup {
  /** Read markers such as "N/A" and "-" as empty. */
  blanks?: boolean;
  /** Read "KES 1,200" and "45%" as numbers. */
  numbers?: boolean;
  /** Treat spellings that differ only by capitals, spaces or hyphens as one value. */
  merge?: boolean;
}

/** The rules kept for whole rows. */
export interface RowCleanup {
  totals?: boolean;
  duplicates?: boolean;
}

/** What a rule would change in the file: how many cells, and a few of them. */
export interface CleanupFinding {
  count: number;
  examples: string[];
}

export type ColumnCleanupFindings = Partial<Record<keyof ColumnCleanup, CleanupFinding>>;
export type RowCleanupFindings = Partial<Record<keyof RowCleanup, CleanupFinding>>;

/** What the rules did to an import, shown on its page. */
export interface CleanupSummary {
  blanks: number;
  numbers: number;
  merged: number;
  /** Cells left empty because their currency or unit differs from the rest of the column. */
  otherUnits: number;
  totals: number;
  duplicates: number;
}

type Cells = Record<string, unknown>;

const MAX_EXAMPLES = 3;

// "None", "Nil" and "Unknown" can be real answers, so they are left alone.
const BLANK_MARKERS = new Set([
  'n/a', 'na', 'n.a.', 'n.a', '#n/a', 'not applicable', 'not available', 'null', 'nan', 'undefined',
  '-', '--', '---', '–', '—', '?', '(blank)', '#ref!', '#value!', '#div/0!', '#name?',
]);

const text = (v: unknown): string => (v == null ? '' : String(v).trim());

export function isBlankMarker(v: unknown): boolean {
  return BLANK_MARKERS.has(text(v).toLowerCase());
}

const CURRENCIES = 'KES|KSH|UGX|USH|TZS|TSH|RWF|ETB|NGN|GHS|ZAR|EGP|USD|EUR|GBP|INR|AED|SAR|CAD|AUD|CHF|JPY|CNY';
const UNIT = `${CURRENCIES}|[$€£¥₦₹]`;
const NUMBER_CELL = new RegExp(`^(${UNIT})?\\.?\\s*([-−]?)\\s*(${UNIT})?\\s*(\\d{1,3}(?:[, ]\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?|\\.\\d+)\\s*(?:/[=-])?\\s*(%|${CURRENCIES})?$`, 'i');
/** One unit, written several ways. */
const SAME_UNIT: Record<string, string> = { KSH: 'KES', USH: 'UGX', TSH: 'TZS', $: 'USD', '€': 'EUR', '£': 'GBP' };

/** "KES 1,200", "(1,200)" or "45%" as a number and its unit, or null when it is not clearly one. */
export function readNumberCell(raw: unknown): { value: number; unit: string } | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: raw, unit: '' } : null;
  let s = text(raw);
  // Accountants write a negative in brackets.
  const bracketed = /^\((.+)\)$/.exec(s);
  if (bracketed) s = bracketed[1]!.trim();
  const m = NUMBER_CELL.exec(s);
  if (!m) return null;
  const units = [m[1], m[3], m[5]].filter((u): u is string => Boolean(u));
  if (units.length > 1 || (bracketed && m[2])) return null;
  const value = Number(m[4]!.replace(/[, ]/g, ''));
  if (!Number.isFinite(value)) return null;
  const unit = (units[0] ?? '').toUpperCase();
  return { value: value && (m[2] || bracketed) ? -value : value, unit: SAME_UNIT[unit] ?? unit };
}

/** Whether a number column already reads this cell without a rule. */
const isPlainNumber = (v: unknown) => typeof v === 'number' || /^-?[\d,]*\.?\d+$/.test(text(v));

/** What spellings of one value have in common: "Full-Time", "full time" and "Full  time". */
export function spellingKey(v: string): string {
  return v.normalize('NFKC').toLowerCase().replace(/[\s_\-–—]+/g, ' ').trim();
}

/**
 * The spelling each value is stored as. A spelling the dataset already uses
 * wins, then the most common one, then the first seen.
 */
export function preferredSpellings(values: string[], known: string[] = []): Map<string, string> {
  const groups = new Map<string, Map<string, number>>();
  for (const v of values) {
    const key = spellingKey(v);
    if (!key) continue;
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(v, (spellings.get(v) ?? 0) + 1);
    groups.set(key, spellings);
  }
  const out = new Map<string, string>();
  for (const [key, spellings] of groups) out.set(key, [...spellings].reduce((best, s) => (s[1] > best[1] ? s : best))[0]);
  for (const k of known) if (out.has(spellingKey(k))) out.set(spellingKey(k), k);
  return out;
}

/** The first cell with anything in it, which is where a spreadsheet writes "Total". */
const firstCell = (row: Cells) => text(Object.values(row).find((v) => text(v) !== ''));
const TOTAL_ROW = /^(grand|sub|overall)?[\s-]*totals?\s*:?$/i;

/** A row a spreadsheet added up, which would count everything twice. */
export function isTotalRow(row: Cells): boolean {
  return TOTAL_ROW.test(firstCell(row));
}

const isEmptyRow = (row: Cells) => Object.values(row).every((v) => text(v) === '');
const rowKey = (row: Cells) => JSON.stringify(Object.entries(row).map(([k, v]) => [k, text(v)]));

// ── Finding rules ────────────────────────────────────────────────────────────

const examplesOf = (cells: string[]) => [...new Set(cells)].slice(0, MAX_EXAMPLES).map((c) => c.slice(0, 40));

/** The rules worth offering for one column's cells. `merge` is decided by the caller, which knows the type. */
export function findColumnCleanup(cells: unknown[]): ColumnCleanupFindings {
  const out: ColumnCleanupFindings = {};
  const filled = cells.filter((v) => text(v) !== '');
  const markers = filled.filter(isBlankMarker);
  if (markers.length) out.blanks = { count: markers.length, examples: examplesOf(markers.map(text)) };

  const values = filled.filter((v) => !isBlankMarker(v));
  const read = values.map(readNumberCell);
  const units = new Set(read.flatMap((r) => (r?.unit ? [r.unit] : [])));
  const marked = values.filter((v, i) => read[i] && !isPlainNumber(v));
  // Shillings and dollars in one column cannot be added up, so that is left for a person.
  if (marked.length && units.size <= 1 && read.filter(Boolean).length >= values.length * 0.9) {
    out.numbers = { count: marked.length, examples: examplesOf(marked.map(text)) };
  }
  return out;
}

/** Values written more than one way, as "Karen / karen". */
export function findSpellings(cells: unknown[]): CleanupFinding | null {
  const values = cells.filter((v) => text(v) !== '' && !isBlankMarker(v)).map(text);
  const preferred = preferredSpellings(values);
  const changed = values.filter((v) => preferred.get(spellingKey(v)) !== v);
  if (!changed.length) return null;
  return { count: changed.length, examples: examplesOf(changed.map((v) => `${v} → ${preferred.get(spellingKey(v))}`)).slice(0, MAX_EXAMPLES) };
}

export function findRowCleanup(rows: Cells[]): RowCleanupFindings {
  const out: RowCleanupFindings = {};
  const totals = rows.filter(isTotalRow);
  if (totals.length) {
    out.totals = { count: totals.length, examples: examplesOf(totals.map(firstCell)) };
  }
  const seen = new Set<string>();
  let repeated = 0;
  for (const row of rows) {
    if (isEmptyRow(row)) continue;
    const key = rowKey(row);
    if (seen.has(key)) repeated++;
    else seen.add(key);
  }
  if (repeated) out.duplicates = { count: repeated, examples: [] };
  return out;
}

// ── Applying rules ───────────────────────────────────────────────────────────

export interface CleanupColumn {
  sourceField: string;
  type: string;
  /** Spellings the dataset already uses. */
  known?: string[];
  cleanup?: ColumnCleanup;
}

/**
 * The rows with the chosen rules applied, each with its place in the file.
 * Rows left out are dropped from the list. The input is not changed.
 */
export function applyCleanup<T extends Cells>(
  rows: T[],
  columns: CleanupColumn[],
  rules: RowCleanup = {},
): { rows: Array<{ row: T; index: number }>; summary: CleanupSummary } {
  const summary: CleanupSummary = { blanks: 0, numbers: 0, merged: 0, otherUnits: 0, totals: 0, duplicates: 0 };
  const seen = new Set<string>();
  const kept: Array<{ row: T; index: number }> = [];
  rows.forEach((row, index) => {
    if (rules.totals && isTotalRow(row)) {
      summary.totals++;
      return;
    }
    if (rules.duplicates && !isEmptyRow(row)) {
      // Compared on every column of the file, not only the ones imported.
      const key = rowKey(row);
      if (seen.has(key)) {
        summary.duplicates++;
        return;
      }
      seen.add(key);
    }
    kept.push({ row: { ...row }, index });
  });

  for (const { sourceField, type, known, cleanup } of columns) {
    if (!cleanup) continue;
    const set = (row: T, value: unknown) => ((row as Cells)[sourceField] = value);
    if (cleanup.blanks) {
      for (const { row } of kept) {
        if (!isBlankMarker(row[sourceField])) continue;
        set(row, null);
        summary.blanks++;
      }
    }
    if (cleanup.numbers && type === 'number') {
      const read = kept.map(({ row }) => readNumberCell(row[sourceField]));
      const counts = new Map<string, number>();
      for (const r of read) if (r?.unit) counts.set(r.unit, (counts.get(r.unit) ?? 0) + 1);
      const unit = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
      kept.forEach(({ row }, i) => {
        const r = read[i];
        if (!r) return;
        if (r.unit && r.unit !== unit) {
          set(row, null);
          summary.otherUnits++;
          return;
        }
        if (!isPlainNumber(row[sourceField])) summary.numbers++;
        set(row, r.value);
      });
    }
    if (cleanup.merge && (type === 'string' || type === 'enum')) {
      const preferred = preferredSpellings(
        kept.map(({ row }) => text(row[sourceField])).filter((v) => v && !isBlankMarker(v)),
        known,
      );
      for (const { row } of kept) {
        const value = text(row[sourceField]);
        const spelling = preferred.get(spellingKey(value));
        if (!spelling || spelling === value) continue;
        set(row, spelling);
        summary.merged++;
      }
    }
  }
  return { rows: kept, summary };
}

/** Cells as the rules would leave them, for guessing a column's type. */
export function cleanedCells(cells: unknown[], findings: ColumnCleanupFindings): string[] {
  return cells
    .filter((v) => text(v) !== '' && !(findings.blanks && isBlankMarker(v)))
    .map((v) => {
      // "Jan 2026" and the like are never numbers with a unit.
      const n = findings.numbers && !parsePeriod(v) ? readNumberCell(v) : null;
      return n ? String(n.value) : String(v);
    });
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** What the rules did, one line each. Empty when they changed nothing. */
export function describeCleanup(s: Partial<CleanupSummary> | null | undefined): string[] {
  if (!s) return [];
  return [
    s.totals ? `${plural(s.totals, 'total row', 'total rows')} left out` : '',
    s.duplicates ? `${plural(s.duplicates, 'repeated row', 'repeated rows')} left out` : '',
    s.blanks ? `${plural(s.blanks, 'cell', 'cells')} such as “N/A” read as empty` : '',
    s.numbers ? `${plural(s.numbers, 'cell', 'cells')} with a currency or % sign read as ${s.numbers === 1 ? 'a number' : 'numbers'}` : '',
    s.merged ? `${plural(s.merged, 'cell', 'cells')} changed to the usual spelling` : '',
    s.otherUnits ? `${plural(s.otherUnits, 'cell', 'cells')} left empty because ${s.otherUnits === 1 ? 'its' : 'their'} currency or unit differs from the rest of the column` : '',
  ].filter(Boolean);
}
