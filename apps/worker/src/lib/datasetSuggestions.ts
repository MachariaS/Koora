// What a file becomes on import (F3.2): people records, or a custom dataset.
//
// A file with a confident name or email column is people data. An ID is not
// enough: interviews, leave and pay all carry one.
// Anything else is proposed as a dataset: a name, a type for each column, a
// time column and its grain. The proposal starts from rules and the AI
// refines it; the AI never sees health, religion or biometric columns, and
// every answer it gives is checked against the file's real columns.

import {
  cleanedCells,
  customKeyFor,
  customLabelFor,
  datasetNameFor,
  findColumnCleanup,
  findRowCleanup,
  findSpellings,
  spellingKey,
  inferCustomType,
  inferGrain,
  isCustomFieldType,
  isTotalRow,
  isDatasetGrain,
  parsePeriod,
  sensitiveCategoryOf,
  suggestDimension,
  type DatasetDraft,
  type DatasetDraftColumn,
} from '@koora/db';
import { adviseDataset } from './ai/datasetAdvisor.js';
import type { ColumnSuggestion } from './mappingSuggestions.js';

const IDENTITY_FIELDS = new Set(['fullName', 'email']);
/** A period cell, including an xlsx day serial. */
export function readPeriod(raw: unknown): Date | null {
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\d{5}(\.\d+)?$/.test(raw.trim()))) {
    const serial = Number(raw);
    if (serial > 20_000 && serial < 80_000) return new Date(Math.round((serial - 25_569) * 86_400_000));
  }
  return parsePeriod(raw);
}

const TIME_NAMES = /^(date|month|period|week|day|year|quarter|time|timestamp)$|(^|[_\s])(date|month|period|week|quarter)$/i;

/** True when the mapping found a confident name or email column. */
export function looksLikePeople(suggestions: ColumnSuggestion[]): boolean {
  return suggestions.some((s) => IDENTITY_FIELDS.has(s.canonicalField) && s.confidence >= 0.7);
}

type Row = Record<string, unknown>;

function valuesOf(rows: Row[], col: string): string[] {
  return rows.map((r) => r[col]).filter((v) => v != null && String(v).trim() !== '').map((v) => String(v));
}

/**
 * Proposes the shared dimension each column carries (F3.3), at most one column
 * per dimension: the time column is the month, and names such as "Clinic" or
 * "Dept" suggest the rest. Pure; the person confirms on the mapping page.
 */
export function assignDimensions(draft: DatasetDraft): DatasetDraft {
  const taken = new Set<string>();
  for (const c of draft.columns) {
    c.dimension = null;
    if (c.sensitiveCategory) continue;
    const d = c.sourceField === draft.timeColumn ? 'month' : suggestDimension(c.sourceField, c.type);
    if (!d || (d === 'month' && c.sourceField !== draft.timeColumn) || taken.has(d)) continue;
    taken.add(d);
    c.dimension = d;
  }
  return draft;
}

/** A dataset proposal from rules alone. Pure. */
export function draftDataset(fileName: string, columns: string[], rows: Row[]): DatasetDraft {
  const used = new Set<string>();
  // A Total row says nothing about what a column holds.
  const records = rows.filter((r) => !isTotalRow(r));
  const draftColumns: DatasetDraftColumn[] = columns.map((sourceField) => {
    const sensitive = sensitiveCategoryOf(sourceField);
    let key = customKeyFor(sourceField);
    for (let n = 2; used.has(key); n += 1) key = `${customKeyFor(sourceField).slice(0, 44)}_${n}`;
    used.add(key);
    // Types are guessed from the cells as the clean-up rules would leave them (D3.4).
    const cleanup = sensitive ? {} : findColumnCleanup(records.map((r) => r[sourceField]));
    const values = cleanedCells(records.map((r) => r[sourceField]), cleanup);
    let type: string = sensitive ? 'string' : inferCustomType(values.slice(0, 50));
    // Few repeated text values read as categories, e.g. clinic or region.
    // xlsx keeps dates as day serials (45658 is 2025-01-01).
    if (type === 'number' && TIME_NAMES.test(sourceField.trim()) && values.length > 0 && values.every((v) => Number(v) > 20_000 && Number(v) < 80_000)) type = 'date';
    if (type === 'string' && values.length >= 4 && new Set(values.map(spellingKey)).size <= Math.max(2, Math.min(20, values.length / 2))) type = 'enum';
    if (type !== 'number') delete cleanup.numbers;
    // Only for categories: in free text, two spellings may be two things.
    const spellings = type === 'enum' ? findSpellings(records.map((r) => r[sourceField])) : null;
    if (spellings) cleanup.merge = spellings;
    return {
      sourceField,
      key,
      label: customLabelFor(sourceField),
      type,
      sensitiveCategory: sensitive,
      ...(Object.keys(cleanup).length ? { cleanup } : {}),
    };
  });

  const dates = draftColumns.filter((c) => c.type === 'date' && !c.sensitiveCategory);
  const time = dates.find((c) => TIME_NAMES.test(c.sourceField.trim())) ?? dates[0] ?? null;
  const parsed = time ? valuesOf(rows, time.sourceField).map(readPeriod).filter((d): d is Date => d !== null) : [];

  return assignDimensions({
    name: datasetNameFor(fileName),
    description: null,
    timeColumn: time?.sourceField ?? null,
    grain: inferGrain(parsed),
    columns: draftColumns,
    aiSuggested: false,
    rowCleanup: findRowCleanup(rows),
  });
}

const TOKEN = /\[[A-Z]+_\d+\]/;

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s && !TOKEN.test(s) && !sensitiveCategoryOf(s) ? s.slice(0, max) : null;
}

/** The rules-based draft, refined by the AI where its answer holds up. */
export async function suggestDataset(params: {
  organisationId: string;
  fileName: string;
  columns: string[];
  rows: Row[];
}): Promise<DatasetDraft> {
  const draft = draftDataset(params.fileName, params.columns, params.rows);
  const open = draft.columns.filter((c) => !c.sensitiveCategory);
  const advice = await adviseDataset({
    organisationId: params.organisationId,
    fileName: params.fileName,
    columns: open.map((c) => ({ name: c.sourceField, type: c.type, sampleValues: valuesOf(params.rows, c.sourceField).slice(0, 3) })),
  });
  if (!advice) return draft;
  draft.aiSuggested = true;

  const name = cleanText(advice.name, 60);
  if (name) draft.name = name;
  draft.description = cleanText(advice.description, 160);
  for (const a of Array.isArray(advice.columns) ? advice.columns : []) {
    const col = open.find((c) => c.sourceField === a?.sourceField);
    if (!col) continue;
    const label = cleanText(a.label, 80);
    if (label) col.label = label;
    // A date or number the rules could not read stays text: the import could not read it either (K2).
    if (isCustomFieldType(a.type) && (a.type !== 'date' || col.type === 'date') && (a.type !== 'number' || col.type === 'number')) {
      col.type = a.type;
    }
  }
  if (advice.timeColumn === null) draft.timeColumn = null;
  else if (open.some((c) => c.sourceField === advice.timeColumn && c.type === 'date')) draft.timeColumn = advice.timeColumn!;
  if (draft.timeColumn && !draft.columns.some((c) => c.sourceField === draft.timeColumn && c.type === 'date')) draft.timeColumn = null;
  if (isDatasetGrain(advice.grain)) draft.grain = advice.grain;
  // The AI may have changed types or the time column, so dimensions are proposed again.
  return assignDimensions(draft);
}
