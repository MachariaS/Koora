// What the nightly watch follows (A1). Every card becomes one or more numbers,
// counted month by month for everyone and for each group, and unusual.ts says
// which months stand out. A card that shows where things stand today, such as
// headcount, has no past to compare: it is followed through what changes it,
// people joining and leaving.
//
// No one can be picked out. A figure is judged only when it covers
// MIN_GROUP_SIZE people, or for joining and leaving when the group has that
// many. Names are read only for the records behind a figure, which a caller
// shows to Owners and Admins alone.

import { createHash } from 'node:crypto';
import { dimensionValueKey, personColumn, prisma } from '@koora/db';
import { MIN_GROUP_SIZE } from './flow';
import { attachRelated, joinValue, type JoinField } from './links';
import {
  ATTRIBUTE_ROW_LIMIT,
  customFieldKey,
  delegateFor,
  dimensionFieldFor,
  isDatasetModel,
  loadCanonicaliser,
  matchesFilter,
  measureRows,
  ratioParts,
  readValue,
  scopeWhere,
  validateMetricConfig,
  type Aggregation,
  type MetricField,
  type MetricFieldRegistry,
  type MetricFilter,
  type MetricModel,
  type Row,
} from './metrics';
import { recordsById, type FoundRecord } from './records';
import { COMPARED_MONTHS, LEARNED_MONTHS, judgeMonth, median, type FigureKind, type MonthFigure, type Verdict } from './unusual';

/** Besides the month running now, the complete months judged each night, so that records entered late still count. */
export const WATCHED_MONTHS = 6;
/** Less than usual, averages and shares wait this long after a month ends: late records would change them. */
export const SETTLING_DAYS = 14;
/** Most groups of one breakdown that are judged, largest first. */
const MAX_GROUPS = 60;
/** A group with this share of everyone in it is everyone by another name. */
const NEARLY_ALL = 0.8;
/** Most groups reported for one number in one month. */
const MAX_FOUND = 3;

// ── From a card's metric to what is followed ─────────────────────────────────

export interface Watch {
  /** Names the number: cards that show the same one share it. */
  key: string;
  model: MetricModel;
  /** People joining and leaving, which are counted against how many were employed. */
  event?: 'hires' | 'leavers';
  figure: FigureKind;
  field: string;
  aggregation: Aggregation;
  filters: MetricFilter[];
  rateFilters: MetricFilter[];
  /** The date that puts a record in its month. */
  dateField: string;
}

export type WatchPlan =
  | {
      ok: true;
      watches: Watch[];
      /** False when the card shows where things stand, and is followed through what changes that. */
      direct: boolean;
      /** The breakdowns the card shows, which are judged group by group. */
      groups: string[];
    }
  /** Why the card cannot be followed, in words. */
  | { ok: false; reason: string };

/** When a role was opened, an application came in or an offer was made. */
const BEGAN: Record<string, string> = { pipelineRole: 'pipelineRole.openedAt', application: 'application.appliedAt', offer: 'offer.extendedAt' };
/** What makes someone an employee today. Joining and leaving are counted without it. */
const EMPLOYED = ['employee.status', 'employee.startDate', 'employee.endDate'];

/** The registry with the one date that cards cannot use yet. */
export const watchFields = (fields: MetricFieldRegistry): MetricFieldRegistry => ({
  ...fields,
  'application.appliedAt': { label: 'Applied date', model: 'application', column: 'appliedAt', type: 'date', aggregations: [], groupable: false, filterable: true },
});

/** Says how far along a record is. New records are always at the start, so counting by it would make every new month look odd. */
const isState = (f: MetricField | undefined) => Boolean(f && (f.type === 'string' || f.type === 'enum') && /\b(status|stage|approval|decision|outcome|progress)\b/i.test(f.label));
const STILL_OPEN = /\b(open|active|pending|new|in progress|ongoing|waiting|awaiting|submitted|requested|draft|on hold|unresolved)\b/i;
const keepsOpenOnes = (f: MetricFilter) => STILL_OPEN.test([f.value ?? ''].flat().join(' ').replace(/_/g, ' '));

function keyOf(watch: Omit<Watch, 'key'>): string {
  if (watch.event && !watch.filters.length) return watch.event;
  const sorted = (filters: MetricFilter[]) =>
    filters.map((f) => JSON.stringify([f.field, f.operator, Array.isArray(f.value) && f.operator !== 'between' ? [...f.value].sort() : (f.value ?? null)])).sort();
  const text = JSON.stringify([watch.field, watch.dateField, sorted(watch.filters), sorted(watch.rateFilters)]);
  return `${watch.event ?? watch.aggregation}:${createHash('sha256').update(text).digest('hex').slice(0, 16)}`;
}
const watchOf = (watch: Omit<Watch, 'key'>): Watch => ({ key: keyOf(watch), ...watch });

const peopleWatch = (event: 'hires' | 'leavers', filters: MetricFilter[]): Watch =>
  watchOf({ model: 'employee', event, figure: 'count', field: 'employee.count', aggregation: 'count', filters, rateFilters: [], dateField: event === 'hires' ? 'employee.startDate' : 'employee.endDate' });

const FIGURES: Partial<Record<Aggregation, FigureKind>> = { count: 'count', distinct_count: 'count', sum: 'sum', average: 'level', rate: 'level' };

/** The date a dataset's records go by: its time column, the one its purpose names, or the only one it has. */
function dateOfDataset(model: MetricModel, fields: MetricFieldRegistry): string | undefined {
  const dates = Object.entries(fields).filter(([, f]) => f.model === model && f.type === 'date' && f.attribute);
  return dates.find(([, f]) => f.grain)?.[0] ?? fields[`${model}.count`]?.about?.date ?? (dates.length === 1 ? dates[0]![0] : undefined);
}

/** How a metric is followed month by month, or why it cannot be. `fields` comes from watchFields. Pure. */
export function planWatch(raw: unknown, fields: MetricFieldRegistry): WatchPlan {
  const no = (reason: string): WatchPlan => ({ ok: false, reason });
  let checked = validateMetricConfig(raw, fields);
  // A ratio moves with the number on top, and the one below it has cards of its own.
  if (checked.ok && checked.config.aggregation === 'ratio') checked = validateMetricConfig(ratioParts(checked.config).numerator, fields);
  if (!checked.ok) return no('It has to be fixed first: a field it uses is missing or no longer fits.');

  const { config, field } = checked;
  const { model } = field;
  const shared = config.dimension ? dimensionFieldFor(model, config.dimension, fields) : null;
  const breakdowns = [config.groupBy, config.splitBy, shared].flatMap((k) => (k ? [k] : []));
  const groups = breakdowns.filter((k) => fields[k]!.type !== 'date' && !fields[k]!.personal && !fields[k]!.periods && !isState(fields[k]));
  const own = config.dateField ?? breakdowns.find((k) => fields[k]!.type === 'date');
  const counting = config.aggregation === 'count';

  if (model === 'employee' && (!own || (counting && (own === 'employee.startDate' || own === 'employee.endDate')))) {
    const filters = config.filters.filter((f) => !EMPLOYED.includes(f.field));
    if (!own) return { ok: true, watches: [peopleWatch('hires', filters), peopleWatch('leavers', filters)], direct: false, groups };
    return { ok: true, watches: [peopleWatch(own === 'employee.startDate' ? 'hires' : 'leavers', filters)], direct: true, groups };
  }

  const figure = FIGURES[config.aggregation];
  if (!figure) return no('One smallest or largest value says too little about a change.');
  if (config.filters.some((f) => fields[f.field]?.latest)) return no('It shows only the latest figures, so there are no earlier months to compare.');
  const date = own ?? BEGAN[model] ?? dateOfDataset(model, fields);
  if (!date) return no('Its records have no date, so there are no earlier months to compare.');
  if (fields[date]!.grain === 'quarter' || fields[date]!.grain === 'year') return no(`Its records come once a ${fields[date]!.grain}, and Koora compares months.`);

  // What is open today was once all there was, so past months are counted with the records since closed.
  const filters = config.filters.filter((f) => !isState(fields[f.field]) || (own && !keepsOpenOnes(f)));
  const direct = Boolean(own) && filters.length === config.filters.length;
  const watch = watchOf({ model, figure, field: config.field, aggregation: config.aggregation, filters, rateFilters: config.aggregation === 'rate' ? config.rateFilters : [], dateField: date });
  return { ok: true, watches: [watch], direct, groups };
}

/** Every field a number reads. */
export const fieldsWatched = (watch: Watch): string[] => [watch.field, watch.dateField, ...watch.filters.map((f) => f.field), ...watch.rateFilters.map((f) => f.field)];

// ── Months ───────────────────────────────────────────────────────────────────
// Imported dates are kept as midnight UTC, so months go by UTC. A month is a
// number that goes up by one, which makes "the 12 before" a subtraction.

const DAY_MS = 86_400_000;
export const monthOf = (date: Date): number => date.getUTCFullYear() * 12 + date.getUTCMonth();
export const monthStart = (month: number): Date => new Date(Date.UTC(Math.floor(month / 12), month % 12, 1));
/** Dates this early stand for "not known". */
const FIRST_DATE = Date.UTC(1971, 0, 1);

const dateOf = (row: Row, field: MetricField): Date | null => {
  const v = readValue(row, field);
  return v instanceof Date && v.getTime() >= FIRST_DATE ? v : null;
};

// ── Reading the records ──────────────────────────────────────────────────────

/** Every record of one kind with what these fields read, or why that cannot be done. */
async function readRecords(organisationId: string, model: MetricModel, keys: readonly string[], fields: MetricFieldRegistry): Promise<Row[] | string> {
  const named = [...new Set(keys)];
  const used = named.flatMap((k) => [k, ...(fields[k]!.calc?.reads ?? []), ...(fields[k]!.unit ?? [])]).map((k) => fields[k]!);
  const select: Record<string, true> = { id: true, attributes: true };
  for (const f of used) {
    const column = f.column ?? f.related?.own.column;
    if (column) select[column] = true;
  }
  const rows: Row[] = await delegateFor(model).findMany({ where: scopeWhere(organisationId, model), select, take: ATTRIBUTE_ROW_LIMIT + 1 });
  if (rows.length > ATTRIBUTE_ROW_LIMIT) return `It reads more than ${ATTRIBUTE_ROW_LIMIT.toLocaleString('en-GB')} records, which is too many to check.`;
  const problem = await attachRelated(organisationId, rows, used, fields);
  if (problem) return problem;
  for (const k of named) fields[k]!.calc?.prepare?.(rows);
  return rows;
}

interface Person {
  /** The field that says it. Left out when each record is a person of its own. */
  key?: string;
  of: (row: Row) => string;
}

/** Says who a record is about, or null for jobs, which are not about people. */
function personOf(model: MetricModel, fields: MetricFieldRegistry): Person | null {
  if (model === 'pipelineRole') return null;
  const each: Person = { of: (row) => String(row.id) };
  if (!isDatasetModel(model)) return each;
  const own = Object.entries(fields).filter(([, f]) => f.model === model);
  const linked = own.find(([, f]) => f.related && !f.related.counts && f.related.other.model === 'employee')?.[1].related!.own.key;
  const named = personColumn(own.flatMap(([, f]) => (f.attribute ? [{ key: f.attribute, label: f.label, type: f.type }] : [])));
  const key = fields[`${model}.count`]?.about?.person ?? linked ?? (named === null ? undefined : customFieldKey(model, named));
  const field = key ? fields[key] : undefined;
  // A record that leaves the person out counts as one with the others that do: too few rather than too many.
  return field ? { key, of: (row) => joinValue(row, field as unknown as JoinField) ?? '' } : each;
}

/**
 * Departments and places with fewer people than may be singled out. Needed
 * for a dataset that does not say who its records are about: twelve sick days
 * in a team of two say plenty about those two.
 */
async function tooSmall(organisationId: string, dimension: 'department' | 'location', canonical: (value: string) => string, today: Date): Promise<Set<string>> {
  const teams = await prisma.employee.groupBy({
    by: [dimension],
    where: { organisationId, [dimension]: { not: null }, OR: [{ endDate: null }, { endDate: { gt: today } }] },
    _count: { _all: true },
  });
  const size = new Map<string, number>();
  for (const team of teams as Array<Partial<Record<typeof dimension, string>> & { _count: { _all: number } }>) {
    const id = dimensionValueKey(canonical(team[dimension]!));
    size.set(id, (size.get(id) ?? 0) + team._count._all);
  }
  return new Set([...size].filter(([, n]) => n < MIN_GROUP_SIZE).map(([id]) => id));
}

interface Reader {
  fields: MetricFieldRegistry;
  rows: Row[];
  person: ReturnType<typeof personOf>;
  /** The spelling a shared department or location goes by. */
  canonical: Map<string, (value: string) => string>;
  /** Groups that must not be singled out, by breakdown. */
  hidden: Map<string, Set<string>>;
  today: Date;
  /** The last month this kind of record has anything in: after it, an empty month means nothing was entered yet. */
  lastMonth: number;
}

/** The records a number is worked out from, up to today. */
const passing = (watch: Watch, { rows, fields, today }: Reader): Row[] => {
  const until = today.getTime() + DAY_MS;
  return rows.filter((row) => {
    if (!watch.filters.every((f) => matchesFilter(row, f, fields))) return false;
    const date = dateOf(row, fields[watch.dateField]!);
    return watch.event ? true : date !== null && date.getTime() < until;
  });
};

/** The group a record is in. Different spellings of one department are one group. */
function groupOf(row: Row, key: string, reader: Reader): { id: string; value: string } | null {
  const v = readValue(row, reader.fields[key]!);
  if (v == null || String(v).trim() === '') return null;
  const canonical = reader.canonical.get(key);
  const value = canonical ? canonical(String(v)) : String(v);
  const id = canonical ? dimensionValueKey(value) : value;
  return id ? { id, value } : null;
}

// ── One number of one group, month by month ──────────────────────────────────

interface Month extends MonthFigure {
  month: number;
  /** How many people it covers, or how many jobs. */
  covers: number;
  /** The records counted. */
  ids: string[];
}

export interface WatchGroup {
  field: string;
  value: string;
}

interface Series {
  group: WatchGroup | null;
  months: Month[];
}

/** People joining or leaving, each month with how many were employed when it began. */
function peopleMonths(watch: Watch, rows: Row[], from: number, to: number, reader: Reader): Month[] {
  const until = reader.today.getTime() + DAY_MS;
  const [start, end] = [reader.fields['employee.startDate']!, reader.fields['employee.endDate']!];
  const months = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => ({ month: from + i, joined: [] as string[], left: [] as string[], people: 0 }));
  for (const row of rows) {
    const [came, went] = [dateOf(row, start), dateOf(row, end)];
    const [first, last] = [came ? monthOf(came) : null, went ? monthOf(went) : Infinity];
    for (const m of months) {
      if (first !== null && first < m.month && last >= m.month) m.people++;
      if (came && first === m.month && came.getTime() < until) m.joined.push(String(row.id));
      if (went && last === m.month && went.getTime() < until) m.left.push(String(row.id));
    }
  }
  return months.map(({ month, joined, left, people }) => {
    const ids = watch.event === 'hires' ? joined : left;
    return { month, value: ids.length, people, covers: people + joined.length, ids };
  });
}

function figureMonths(watch: Watch, rows: Row[], from: number, to: number, reader: Reader): Month[] {
  const { fields, person } = reader;
  const inMonth = new Map<number, Row[]>();
  for (const row of rows) {
    const month = monthOf(dateOf(row, fields[watch.dateField]!)!);
    (inMonth.get(month) ?? inMonth.set(month, []).get(month)!).push(row);
  }
  const field = fields[watch.field]!;
  const out: Month[] = [];
  for (let month = from; month <= to; month++) {
    const all = inMonth.get(month) ?? [];
    // Only records that hold the number count towards an average.
    const held = watch.aggregation === 'average' ? all.filter((r) => typeof readValue(r, field) === 'number') : all;
    const covers = person ? new Set(held.map(person.of)).size : held.length;
    // An average of a few people is theirs, not the group's, and nothing has no average.
    if (watch.figure === 'level' && covers < MIN_GROUP_SIZE) continue;
    out.push({ month, value: measureRows(held, field, watch, fields), covers, ids: held.map((r) => String(r.id)) });
  }
  return out;
}

/** The number for everyone, then for each group of each breakdown. */
function seriesOf(watch: Watch, groups: readonly string[], reader: Reader): Series[] {
  const { fields, today } = reader;
  const date = fields[watch.dateField]!;
  const rows = passing(watch, reader);
  const firstMonth = (list: Row[]) => list.reduce((min, r) => Math.min(min, monthOf(dateOf(r, date) ?? today)), Infinity);
  const now = monthOf(today);
  // Records often begin part way through a month, so the first one may be short. Leavers are
  // recorded from some day on for the whole company, whichever of them this card counts.
  const recorded = (watch.event ? firstMonth(reader.rows.filter((r) => dateOf(r, date))) : firstMonth(rows)) + 1;
  const earliest = Math.max(recorded, now - WATCHED_MONTHS - LEARNED_MONTHS);

  const months = (list: Row[], from: number) => (watch.event ? peopleMonths : figureMonths)(watch, list, from, now, reader);
  const covered = (list: Month[]) => list.reduce((n, m) => n + m.covers, 0);
  const everyone = months(rows, earliest);
  const out: Series[] = [{ group: null, months: everyone }];
  for (const key of new Set(groups)) {
    const found = new Map<string, { value: string; rows: Row[] }>();
    for (const row of rows) {
      const at = groupOf(row, key, reader);
      if (!at || reader.hidden.get(key)?.has(at.id)) continue;
      const group = found.get(at.id) ?? { value: at.value, rows: [] };
      found.set(at.id, group);
      group.rows.push(row);
    }
    const largest = [...found.values()].sort((a, b) => b.rows.length - a.rows.length).slice(0, MAX_GROUPS);
    for (const { value, rows: members } of largest) {
      // A group that did not exist yet had no quiet months.
      const own = months(members, watch.event ? earliest : Math.max(earliest, firstMonth(members)));
      if (covered(own) < NEARLY_ALL * covered(everyone)) out.push({ group: { field: key, value }, months: own });
    }
  }
  return out;
}

// ── What stands out ──────────────────────────────────────────────────────────

export interface Finding {
  watch: Watch;
  /** Null for everyone. */
  group: WatchGroup | null;
  month: number;
  /** The month is not over, so this is what has happened so far. */
  soFar: boolean;
  value: number;
  verdict: Verdict;
  /** For joining and leaving: how many people the group had when the month began. */
  people?: number;
  /** How many people the figure covers, or how many jobs. */
  covers: number;
  /** The months it was compared with and then itself, oldest first. */
  months: Array<{ month: number; value: number }>;
  /** The records counted. Findings of two numbers about exactly the same ones are one event. */
  ids: string[];
  /** Another finding of this number tells of the same event, so this one is not worth a second word. */
  echo: boolean;
}

interface Candidate extends Omit<Finding, 'echo'> {
  /** What the rules say about another value in its place. */
  judge: (value: number) => Verdict | null;
}

/** How far a share moves by chance when it covers this many records. */
function noiseOfShare(before: Month[], now: Month): number {
  const records = before.reduce((n, m) => n + m.ids.length, 0);
  const share = (before.reduce((n, m) => n + (m.value / 100) * m.ids.length, 0) + 0.5) / (records + 1);
  return 100 * Math.sqrt((share * (1 - share)) / now.ids.length);
}

/** The months of one group that stand out, by less than `limit` by chance. */
function standingOut(watch: Watch, series: Series, limit: number, reader: Reader): Candidate[] {
  const { today, person, lastMonth } = reader;
  const now = monthOf(today);
  const { event, figure } = watch;
  // Nobody was there, so nobody could leave: such a month says nothing about the others.
  const months = event ? series.months.filter((m) => m.people! > 0) : series.months;
  return months.flatMap((at, i): Candidate[] => {
    if (at.month < now - WATCHED_MONTHS) return [];
    const before = months.slice(0, i);
    const noise = watch.aggregation === 'rate' ? noiseOfShare(before, at) : 0;
    const judge = (value: number) => judgeMonth(figure, before, { value, people: at.people }, noise);
    const verdict = judge(at.value);
    if (!verdict || verdict.chance >= limit) return [];

    const settled = today.getTime() >= monthStart(at.month + 1).getTime() + SETTLING_DAYS * DAY_MS;
    if ((verdict.direction === 'low' || figure === 'level') && !settled) return [];
    if (verdict.direction === 'low' && lastMonth <= at.month) return [];
    const covers = verdict.direction === 'low' && !event ? median(before.slice(-COMPARED_MONTHS).map((m) => m.covers)) : at.covers;
    if ((event || person) && covers < MIN_GROUP_SIZE) return [];

    return [
      {
        watch,
        group: series.group,
        month: at.month,
        soFar: at.month === now,
        value: at.value,
        verdict,
        ...(event ? { people: at.people! } : {}),
        covers: at.covers,
        months: months.slice(Math.max(0, i - COMPARED_MONTHS), i + 1).map(({ month, value }) => ({ month, value })),
        ids: at.ids,
        judge,
      },
    ];
  });
}

/**
 * One event shows in every breakdown: three people leaving Engineering also
 * left Nairobi, and the company. This tells it by the breakdown where it
 * stands out most, and of everyone only when that is still unusual without
 * those groups. The rest are marked as echoes.
 */
function tellOnce(found: Candidate[], limit: number): Finding[] {
  const whole = found.find((f) => !f.group);
  const byField = new Map<string, Candidate[]>();
  for (const f of found) if (f.group) (byField.get(f.group.field) ?? byField.set(f.group.field, []).get(f.group.field)!).push(f);
  const least = (list: Candidate[]) => Math.min(...list.map((f) => f.verdict.chance));
  const groups = ([...byField.values()].sort((a, b) => least(a) - least(b))[0] ?? []).sort((a, b) => a.verdict.chance - b.verdict.chance).slice(0, MAX_FOUND);
  const rest = whole && whole.watch.figure !== 'level' ? whole.judge(whole.value - groups.reduce((n, g) => n + g.value - g.verdict.usual, 0)) : null;
  const keepWhole = whole && (!groups.length || (rest?.direction === whole.verdict.direction && rest.chance < limit));
  const told = new Set([...(keepWhole ? [whole] : []), ...groups]);
  return found.map((f) => {
    const { judge: _, ...finding } = f;
    return { ...finding, echo: !told.has(f) };
  });
}

export interface WatchRequest {
  watch: Watch;
  groups: readonly string[];
}

export interface WatchResult {
  findings: Finding[];
  /** Numbers that could not be judged this time, by key, with why. */
  problems: Map<string, string>;
}

/** A reader for one kind of record, or why there is none. */
async function readerFor(organisationId: string, model: MetricModel, requests: readonly WatchRequest[], fields: MetricFieldRegistry, today: Date): Promise<Reader | string> {
  const person = personOf(model, fields);
  const dates = model === 'employee' ? ['employee.startDate', 'employee.endDate'] : [...new Set(requests.map((r) => r.watch.dateField))];
  const groups = [...new Set(requests.flatMap((r) => r.groups))];
  const rows = await readRecords(organisationId, model, [...requests.flatMap((r) => fieldsWatched(r.watch)), ...groups, ...dates, ...(person?.key ? [person.key] : [])], fields);
  if (typeof rows === 'string') return rows;
  const canonical: Reader['canonical'] = new Map();
  const hidden: Reader['hidden'] = new Map();
  for (const key of groups) {
    const { dimension } = fields[key]!;
    if (!dimension) continue;
    const spelling = await loadCanonicaliser(organisationId, dimension);
    canonical.set(key, spelling);
    if (isDatasetModel(model) && !person?.key && (dimension === 'department' || dimension === 'location')) hidden.set(key, await tooSmall(organisationId, dimension, spelling, today));
  }
  const until = today.getTime() + DAY_MS;
  let lastMonth = -Infinity;
  for (const row of rows) {
    for (const key of dates) {
      const date = dateOf(row, fields[key]!);
      if (date && date.getTime() < until) lastMonth = Math.max(lastMonth, monthOf(date));
    }
  }
  return { fields, rows, person, canonical, hidden, today, lastMonth };
}

/**
 * Judges every number, and returns the months that would come by chance less
 * often than `limit`. `today` is midnight UTC of the organisation's own day,
 * and `fields` comes from watchFields.
 */
export async function watchNumbers(organisationId: string, requests: readonly WatchRequest[], fields: MetricFieldRegistry, today: Date, limit: number): Promise<WatchResult> {
  const findings: Finding[] = [];
  const problems = new Map<string, string>();
  for (const model of new Set(requests.map((r) => r.watch.model))) {
    const mine = requests.filter((r) => r.watch.model === model);
    const reader = await readerFor(organisationId, model, mine, fields, today);
    if (typeof reader === 'string') {
      for (const { watch } of mine) problems.set(watch.key, reader);
      continue;
    }
    for (const { watch, groups } of mine) {
      const units = fields[watch.field]!.unit ?? [];
      if (units.length && new Set(passing(watch, reader).map((r) => units.map((k) => String(readValue(r, fields[k]!))).join('|'))).size > 1) {
        problems.set(watch.key, 'It mixes pay in different currencies, or paid at different intervals.');
        continue;
      }
      const series = seriesOf(watch, groups, reader);
      // The last complete month needs a year before it.
      const whole = series[0]!.months.filter((m) => m.month < monthOf(today) && (!watch.event || m.people! > 0));
      if (whole.length <= COMPARED_MONTHS) {
        problems.set(watch.key, watch.figure === 'level' ? `It needs ${COMPARED_MONTHS} earlier months with at least ${MIN_GROUP_SIZE} records each.` : 'It needs a year of earlier months to compare.');
        continue;
      }
      const found = series.flatMap((s) => standingOut(watch, s, limit, reader));
      for (const month of new Set(found.map((f) => f.month))) {
        for (const direction of ['high', 'low'] as const) {
          findings.push(...tellOnce(found.filter((f) => f.month === month && f.verdict.direction === direction), limit));
        }
      }
    }
  }
  return { findings: findings.sort((a, b) => b.month - a.month || a.verdict.chance - b.verdict.chance), problems };
}

// ── The records behind a figure ──────────────────────────────────────────────

/** The records one finding counted, with names, for an Owner or Admin. Picked by the same code that counted them. */
export async function recordsBehind(
  organisationId: string,
  finding: { watch: Watch; group: WatchGroup | null; month: number },
  fields: MetricFieldRegistry,
  today: Date,
): Promise<{ total: number; rows: FoundRecord[] }> {
  const { watch, group, month } = finding;
  const reader = await readerFor(organisationId, watch.model, [{ watch, groups: group ? [group.field] : [] }], fields, today);
  if (typeof reader === 'string') return { total: 0, rows: [] };
  const date = fields[watch.dateField]!;
  const until = today.getTime() + DAY_MS;
  const wanted = group && (reader.canonical.has(group.field) ? dimensionValueKey(group.value) : group.value);
  const rows = passing(watch, reader)
    .flatMap((row) => {
      const at = dateOf(row, date);
      return at && monthOf(at) === month && at.getTime() < until && (!group || groupOf(row, group.field, reader)?.id === wanted) ? [{ id: String(row.id), at: at.getTime() }] : [];
    })
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const keys = watch.event
    ? ['employee.jobTitle', 'employee.department', 'employee.startDate', ...(watch.event === 'leavers' ? ['employee.endDate'] : [])]
    : [...new Set([watch.dateField, ...(group ? [group.field] : []), watch.field])];
  return { total: rows.length, rows: await recordsById(organisationId, watch.model, rows.map((r) => r.id), keys, fields) };
}
