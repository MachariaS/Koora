// ── Links between datasets (D1.4) ────────────────────────────────────────────
// Checking, saving and suggesting links. What a link adds to a card is in
// links.ts. Every read and write is scoped to one organisation.

import { isBlankMarker, prisma, type DatasetDraftLink } from '@koora/db';
import {
  joinFieldFor,
  joinFields,
  joinValue,
  loadJoinRows,
  readJoinRows,
  uniqueByValue,
  type JoinField,
} from './links';
import { ATTRIBUTE_ROW_LIMIT, getMetricFields, isKnownModel, modelLabelFor, type MetricFieldRegistry, type MetricModel, type Row } from './metrics';

export class DatasetLinkError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export const MAX_DATASET_LINKS = 50;
/** Records of each dataset compared when looking for links. */
const SUGGEST_ROWS = 2_000;
const SUGGEST_DATASETS = 15;
const MAX_SUGGESTIONS = 5;
/** Fewer matches than this is more likely chance than a link. */
const SUGGEST_MATCH = 0.5;

export interface LinkEnd {
  key: string;
  label: string;
  entity: MetricModel;
  dataset: string;
}

export interface LinkCheck {
  /** Each `from` record finds at most one `to` record. */
  from: LinkEnd;
  to: LinkEnd;
  /** Records on the `from` side, and how many of them have a match. */
  rows: number;
  matched: number;
  /** Records on the `from` side with nothing to match on. */
  blank: number;
  /** Values on the `to` side that fit more than one record, and so match none. */
  repeated: number;
  matchPercent: number;
}

export interface DatasetLinkView {
  id: string;
  from: LinkEnd | null;
  to: LinkEnd | null;
  check: LinkCheck | null;
  /** Why it adds no fields, or why they may be incomplete. */
  problem?: string;
}

function endOf(field: JoinField, fields: MetricFieldRegistry): LinkEnd {
  return { key: field.key, label: field.label, entity: field.model, dataset: modelLabelFor(field.model, fields) };
}

function measureLink(from: JoinField, to: JoinField, fromRows: Row[], toRows: Row[], fields: MetricFieldRegistry): LinkCheck {
  const { byValue, repeated } = uniqueByValue(toRows, to);
  let matched = 0;
  let blank = 0;
  for (const row of fromRows) {
    const value = joinValue(row, from);
    if (value === null) blank++;
    else if (byValue.has(value)) matched++;
  }
  return {
    from: endOf(from, fields),
    to: endOf(to, fields),
    rows: fromRows.length,
    matched,
    blank,
    repeated: repeated.size,
    // Rounded down, so 100 always means every record.
    matchPercent: fromRows.length ? Math.floor((matched / fromRows.length) * 100) : 0,
  };
}

async function rowsFor(organisationId: string, model: MetricModel, wanted: JoinField[], fields: MetricFieldRegistry): Promise<Row[]> {
  const rows = await loadJoinRows(organisationId, model, wanted);
  if (!rows) {
    throw new DatasetLinkError(`${modelLabelFor(model, fields)} has more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString()} rows, which is too many to link.`, 422);
  }
  return rows;
}

/** Works out which side is which and how much matches, or says why the two cannot be linked. */
export async function checkDatasetLink(organisationId: string, aKey: string, bKey: string, registry?: MetricFieldRegistry): Promise<LinkCheck> {
  const fields = registry ?? (await getMetricFields(organisationId));
  const a = joinFieldFor(aKey, fields);
  const b = joinFieldFor(bKey, fields);
  if (!a || !b) throw new DatasetLinkError('One of those fields does not exist, or cannot be matched on.', 404);
  if (a.key === b.key) throw new DatasetLinkError('Choose two different fields.', 422);
  const aRows = await rowsFor(organisationId, a.model, [a], fields);
  const bRows = await rowsFor(organisationId, b.model, [b], fields);
  const aSide = uniqueByValue(aRows, a);
  const bSide = uniqueByValue(bRows, b);
  for (const [field, side] of [[a, aSide], [b, bSide]] as const) {
    if (!side.byValue.size && !side.repeated.size) {
      throw new DatasetLinkError(`${field.label} in ${modelLabelFor(field.model, fields)} has no values yet.`, 422);
    }
  }
  if (aSide.repeated.size && bSide.repeated.size) {
    const count = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'value' : 'values'}`;
    throw new DatasetLinkError(
      `Both sides repeat: ${count(aSide.repeated.size)} of ${a.label} and ${count(bSide.repeated.size)} of ${b.label} belong to more than one record. ` +
        'Koora could not tell which records go together, and would count some twice. Match on a field that is different for every record on one side, such as an email or an ID.',
      422,
    );
  }
  // When each record matches one record, the dataset takes its fields from the employee, not the other way round.
  const swap = bSide.repeated.size > 0 || (a.model === 'employee' && !aSide.repeated.size);
  const check = swap ? measureLink(b, a, bRows, aRows, fields) : measureLink(a, b, aRows, bRows, fields);
  if (!check.matched) throw new DatasetLinkError(`No value of ${a.label} is the same as a value of ${b.label}, so nothing would match.`, 422);
  return check;
}

const samePair = (l: { fromField: string; toField: string }, a: string, b: string) =>
  (l.fromField === a && l.toField === b) || (l.fromField === b && l.toField === a);

export async function createDatasetLink(organisationId: string, createdByUserId: string, aKey: string, bKey: string) {
  const existing = await prisma.datasetLink.findMany({ where: { organisationId, archivedAt: null } });
  if (existing.some((l) => samePair(l, aKey, bKey))) throw new DatasetLinkError('Those two fields are already linked.', 409);
  if (existing.length >= MAX_DATASET_LINKS) {
    throw new DatasetLinkError(`An organisation can have ${MAX_DATASET_LINKS} links. Remove one first.`, 409);
  }
  const check = await checkDatasetLink(organisationId, aKey, bKey);
  const link = await prisma.datasetLink.create({
    data: { organisationId, createdByUserId, fromField: check.from.key, toField: check.to.key },
  });
  return { link, check };
}

async function owned(organisationId: string, id: string, archived: boolean) {
  const row = await prisma.datasetLink.findFirst({ where: { id, organisationId, archivedAt: archived ? { not: null } : null } });
  if (!row) throw new DatasetLinkError('That link does not exist.', 404);
  return row;
}

/** Takes a link out of use. Cards that use its fields say so until it is put back. */
export async function removeDatasetLink(organisationId: string, id: string) {
  const row = await owned(organisationId, id, false);
  return prisma.datasetLink.update({ where: { id: row.id }, data: { archivedAt: new Date() } });
}

export async function restoreDatasetLink(organisationId: string, id: string) {
  const row = await owned(organisationId, id, true);
  const active = await prisma.datasetLink.findMany({ where: { organisationId, archivedAt: null } });
  if (active.some((l) => samePair(l, row.fromField, row.toField))) throw new DatasetLinkError('Those two fields are already linked.', 409);
  if (active.length >= MAX_DATASET_LINKS) throw new DatasetLinkError(`An organisation can have ${MAX_DATASET_LINKS} links. Remove one first.`, 409);
  return prisma.datasetLink.update({ where: { id: row.id }, data: { archivedAt: null } });
}

/** The organisation's links, each measured on the data as it is now. */
export async function listDatasetLinks(organisationId: string, only?: ReadonlySet<string>): Promise<DatasetLinkView[]> {
  const [all, fields] = await Promise.all([
    prisma.datasetLink.findMany({ where: { organisationId, archivedAt: null }, orderBy: { createdAt: 'asc' } }),
    getMetricFields(organisationId),
  ]);
  const links = all
    .filter((l) => !only || only.has(l.id))
    .map((l) => ({ id: l.id, from: joinFieldFor(l.fromField, fields), to: joinFieldFor(l.toField, fields) }));
  // Each dataset is read once, however many links it has.
  const wanted = new Map<MetricModel, JoinField[]>();
  for (const { from, to } of links) {
    if (from && to) for (const f of [from, to]) wanted.set(f.model, [...(wanted.get(f.model) ?? []), f]);
  }
  const rows = new Map<MetricModel, Row[] | null>();
  for (const [model, needed] of wanted) rows.set(model, await loadJoinRows(organisationId, model, needed));

  return links.map(({ id, from, to }) => {
    const ends = { id, from: from && endOf(from, fields), to: to && endOf(to, fields) };
    if (!from || !to) return { ...ends, check: null, problem: 'A field or dataset it uses is no longer there.' };
    const [fromRows, toRows] = [rows.get(from.model), rows.get(to.model)];
    if (!fromRows || !toRows) {
      return { ...ends, check: null, problem: `A dataset has more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString()} rows, so its linked fields cannot be used.` };
    }
    const check = measureLink(from, to, fromRows, toRows, fields);
    const problem = check.repeated
      ? `${check.repeated.toLocaleString()} ${check.repeated === 1 ? 'value' : 'values'} of ${to.label} now ${check.repeated === 1 ? 'belongs' : 'belong'} to more than one record. Rows with ${check.repeated === 1 ? 'it' : 'them'} are left unmatched.`
      : undefined;
    return { ...ends, check, ...(problem ? { problem } : {}) };
  });
}

const GENERIC = new Set(['id', 'name', 'number', 'no', 'code', 'the', 'of', 'full', 'type', 'status']);

interface Named {
  label: string;
  dimension?: string | null;
}

/** Whether two fields sound like the same thing: the same shared dimension, or a telling word in common. */
function soundAlike(a: Named, b: Named): boolean {
  if (a.dimension && a.dimension === b.dimension) return true;
  const words = (label: string) => label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const [aw, bw] = [words(a.label), words(b.label)];
  return aw.join(' ') === bw.join(' ') || aw.some((w) => w.length > 2 && !GENERIC.has(w) && bw.includes(w));
}

/**
 * Links worth offering, from field names and values in common. Worked out here
 * rather than by AI, because it compares people's emails and IDs.
 */
export async function suggestDatasetLinks(organisationId: string): Promise<LinkCheck[]> {
  const [existing, fields] = await Promise.all([
    prisma.datasetLink.findMany({ where: { organisationId, archivedAt: null } }),
    getMetricFields(organisationId),
  ]);
  const models = [...new Set(Object.values(fields).map((f) => f.model))].filter((m) => isKnownModel(m, fields)).slice(0, SUGGEST_DATASETS);
  const samples: Array<{ field: JoinField; rows: number; values: string[]; distinct: Set<string>; unique: boolean; capped: boolean }> = [];
  for (const model of models) {
    const candidates = joinFields(model, fields).filter((f) => !f.restricted);
    if (!candidates.length) continue;
    const read = await readJoinRows(organisationId, model, candidates, SUGGEST_ROWS + 1);
    const capped = read.length > SUGGEST_ROWS;
    const rows = read.slice(0, SUGGEST_ROWS);
    for (const field of candidates) {
      const values = rows.flatMap((r) => joinValue(r, field) ?? []);
      const distinct = new Set(values);
      if (distinct.size > 1) samples.push({ field, rows: rows.length, values, distinct, unique: distinct.size === values.length, capped });
    }
  }
  const linked = new Set(existing.flatMap((l) => {
    const [from, to] = [joinFieldFor(l.fromField, fields), joinFieldFor(l.toField, fields)];
    return from && to ? [[from.model, to.model].sort().join('|')] : [];
  }));

  const named = (f: JoinField): Named => ({ label: f.label, dimension: fields[f.key]?.dimension });
  const found: Array<{ a: string; b: string; pair: string; score: number }> = [];
  for (const many of samples) {
    for (const one of samples) {
      if (!one.unique || many.field.model === one.field.model) continue;
      const pair = [many.field.model, one.field.model].sort().join('|');
      if (linked.has(pair)) continue;
      const alike = soundAlike(named(many.field), named(one.field));
      // Small numbers match by chance, so a number has to sound right too.
      if (!alike && (many.field.type === 'number' || one.field.type === 'number')) continue;
      const share = many.values.filter((v) => one.distinct.has(v)).length / many.rows;
      // Part of a large dataset shows fewer matches than there are; the full check below decides.
      if (share < (one.capped ? SUGGEST_MATCH / 10 : SUGGEST_MATCH)) continue;
      found.push({ a: many.field.key, b: one.field.key, pair, score: share + (alike ? 0.5 : 0) });
    }
  }
  const out: LinkCheck[] = [];
  const offered = new Set<string>();
  let checks = 0;
  for (const f of found.sort((x, y) => y.score - x.score)) {
    if (offered.has(f.pair) || out.length >= MAX_SUGGESTIONS || checks >= MAX_SUGGESTIONS * 2) continue;
    checks++;
    try {
      const check = await checkDatasetLink(organisationId, f.a, f.b, fields);
      if (check.matched / check.rows < SUGGEST_MATCH) continue;
      out.push(check);
      offered.add(f.pair);
    } catch (err) {
      if (!(err instanceof DatasetLinkError)) throw err;
    }
  }
  return out;
}

export interface FileColumn {
  sourceField: string;
  label: string;
  type: string;
  dimension?: string | null;
}

/**
 * Links worth offering between a file being imported and the datasets the
 * organisation has (D3.4), at most one per dataset. Found by rules, like the
 * suggestions above. Returns names and a match rate, never a value.
 */
export async function suggestFileLinks(organisationId: string, columns: FileColumn[], rows: Row[]): Promise<DatasetDraftLink[]> {
  const usable = columns.filter((c) => c.type !== 'date');
  if (!usable.length || !rows.length) return [];
  const fields = await getMetricFields(organisationId);
  const models = [...new Set(Object.values(fields).map((f) => f.model))].filter((m) => isKnownModel(m, fields)).slice(0, SUGGEST_DATASETS);

  // The file is not in Koora yet, so its columns stand in as fields of a dataset of its own.
  const file = usable.map((column) => {
    const field = { key: column.sourceField, label: column.label, model: 'ds_file', type: column.type, column: column.sourceField } as JoinField;
    const cells = rows.map((r) => ({ [column.sourceField]: isBlankMarker(r[column.sourceField]) ? null : r[column.sourceField] }));
    const values = cells.flatMap((r) => joinValue(r, field) ?? []);
    const distinct = new Set(values);
    return { column, field, cells, values, distinct, unique: distinct.size === values.length };
  });

  const out: DatasetDraftLink[] = [];
  for (const model of models) {
    const candidates = joinFields(model, fields).filter((f) => !f.restricted);
    if (!candidates.length) continue;
    const read = await readJoinRows(organisationId, model, candidates, SUGGEST_ROWS + 1);
    const capped = read.length > SUGGEST_ROWS;
    const found: Array<{ mine: (typeof file)[number]; theirs: JoinField; score: number }> = [];
    for (const theirs of candidates) {
      const values = read.flatMap((r) => joinValue(r, theirs) ?? []);
      const distinct = new Set(values);
      if (distinct.size < 2) continue;
      for (const mine of file) {
        if (mine.distinct.size < 2) continue;
        const alike = soundAlike(mine.column, { label: theirs.label, dimension: fields[theirs.key]?.dimension });
        if (!alike && (mine.column.type === 'number' || theirs.type === 'number')) continue;
        // One side has to be different for every record, or rows would be counted twice.
        const shares = [
          distinct.size === values.length ? mine.values.filter((v) => distinct.has(v)).length / rows.length : 0,
          mine.unique ? values.filter((v) => mine.distinct.has(v)).length / read.length : 0,
        ];
        const share = Math.max(...shares);
        if (share >= (capped ? SUGGEST_MATCH / 10 : SUGGEST_MATCH)) found.push({ mine, theirs, score: share + (alike ? 0.5 : 0) });
      }
    }
    // Part of a dataset can look unique, or short of matches, so the best few are measured on all of it.
    for (const { mine, theirs } of found.sort((a, b) => b.score - a.score).slice(0, 2)) {
      const all = capped ? await loadJoinRows(organisationId, model, [theirs]) : read;
      if (!all) continue;
      const check = uniqueByValue(all, theirs).repeated.size
        ? uniqueByValue(mine.cells, mine.field).repeated.size
          ? null
          : measureLink(theirs, mine.field, all, mine.cells, fields)
        : measureLink(mine.field, theirs, mine.cells, all, fields);
      if (!check || check.matched / check.rows < SUGGEST_MATCH) continue;
      out.push({
        sourceField: mine.column.sourceField,
        fieldKey: theirs.key,
        fieldLabel: theirs.label,
        dataset: modelLabelFor(model, fields),
        matchPercent: check.matchPercent,
      });
      break;
    }
  }
  return out.sort((a, b) => b.matchPercent - a.matchPercent).slice(0, MAX_SUGGESTIONS);
}

// ── Links between the tabs of a workbook (F4) ────────────────────────────────

export interface WorkbookTab {
  id: string;
  /** Koora links jobs, applications and offers itself, so only links with a dataset are offered. */
  dataset: boolean;
  /** The columns that can be matched on once the tab is in Koora. */
  columns: FileColumn[];
  rows: Row[];
}

export interface WorkbookLink {
  /** Each record of `from` finds at most one of `to`. */
  from: { tab: string; column: string };
  to: { tab: string; column: string };
  matchPercent: number;
}

/** More than this on one review screen stops being a help. */
const MAX_WORKBOOK_LINKS = 20;

/**
 * Links worth offering between the tabs of one workbook, before any of it is in
 * Koora: at most one for each pair of tabs, by the same rules as above. Pure;
 * returns column names and a match rate, never a value.
 */
export function suggestWorkbookLinks(tabs: WorkbookTab[]): WorkbookLink[] {
  const sides = tabs.flatMap((tab) =>
    tab.columns
      .filter((c) => c.type !== 'date')
      .map((column) => {
        const field = { key: column.sourceField, label: column.label, model: 'ds_tab', type: column.type, column: column.sourceField } as JoinField;
        const values = tab.rows.flatMap((r) => (isBlankMarker(r[column.sourceField]) ? [] : (joinValue(r, field) ?? [])));
        const distinct = new Set(values);
        return { tab, column, values: values.slice(0, SUGGEST_ROWS), rows: Math.min(tab.rows.length, SUGGEST_ROWS), distinct, unique: distinct.size === values.length };
      })
      .filter((s) => s.distinct.size > 1),
  );
  const found: Array<WorkbookLink & { pair: string; score: number }> = [];
  for (const one of sides) {
    if (!one.unique) continue;
    for (const many of sides) {
      if (many.tab === one.tab || (!many.tab.dataset && !one.tab.dataset)) continue;
      const alike = soundAlike(many.column, one.column);
      if (!alike && (many.column.type === 'number' || one.column.type === 'number')) continue;
      const share = many.values.filter((v) => one.distinct.has(v)).length / many.rows;
      if (share < SUGGEST_MATCH) continue;
      found.push({
        from: { tab: many.tab.id, column: many.column.sourceField },
        to: { tab: one.tab.id, column: one.column.sourceField },
        matchPercent: Math.floor(share * 100),
        pair: [many.tab.id, one.tab.id].sort().join('|'),
        score: share + (alike ? 0.5 : 0),
      });
    }
  }
  const offered = new Set<string>();
  return found
    .sort((a, b) => b.score - a.score)
    .filter((l) => !offered.has(l.pair) && offered.add(l.pair))
    .slice(0, MAX_WORKBOOK_LINKS)
    .map(({ from, to, matchPercent }) => ({ from, to, matchPercent }));
}
