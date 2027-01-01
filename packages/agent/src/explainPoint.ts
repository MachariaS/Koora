// Explain from any point (D3.2). Compares one bar or point of a card with the
// period before it and breaks both down by every category field, to find the
// groups that moved most. Koora works out every number here; the AI is only
// asked to put them into words, and the numbers are shown beside its answer.

import { periodLabel } from '@koora/db';
import {
  MEMBER_ACCESS,
  MIN_GROUP_SIZE,
  applyDashboardFilters,
  dimensionFieldFor,
  executeMetric,
  fieldsUsedBy,
  filterKeyFor,
  resolveMetricWindow,
  validateMetricConfig,
  type DashboardFilters,
  type MetricConfig,
  type MetricFieldRegistry,
  type MetricResult,
  type MetricSplit,
} from '@koora/analytics';
import { formatVisualValue } from './visual';

const DAY_MS = 86_400_000;
/** Each field is another pass over the records, so a very wide dataset is not searched to the end. */
const MAX_FIELDS = 10;
/** More values than this name single records rather than groups. */
const MAX_VALUES = 60;
const ROWS_PER_FIELD = 5;

export interface PointPart {
  label: string;
  /** Null when the group had no records in that period. */
  current: number | null;
  previous: number | null;
  /** How far the group moved the number. With basis "own", only its own change. */
  effect: number;
}

export interface PointField {
  field: string;
  label: string;
  /** The groups that moved most, largest first. */
  parts: PointPart[];
  /** Groups that changed but are not listed. */
  more: number;
  /** What choosing a group filters the dashboard by, when it can. */
  filterKey?: string;
}

export interface PointExplanation {
  label: string;
  current: number;
  previous: number;
  change: number;
  /** Null when the earlier value was 0. */
  changePercent: number | null;
  valueFormat: NonNullable<MetricResult['valueFormat']>;
  currentPeriod: string;
  previousPeriod: string;
  /**
   * parts: the groups' changes add up to the whole change (counts and sums).
   * weighted: so do their effects, which allow for how many records each has (averages and rates).
   * own: each group's own change; they do not add up (minimums, ratios and the like).
   */
  basis: 'parts' | 'weighted' | 'own';
  fields: PointField[];
  /** What to keep in mind, e.g. that a month is not over. */
  notes: string[];
}

export type PointAnswer = { ok: true; explanation: PointExplanation } | { ok: false; error: string };

type Cell = MetricSplit['cells'][number];
/** One period of the point: its total, and its groups by a field. */
interface Side {
  value: number | null;
  cells: Map<string, Cell>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);
const fail = (error: string): PointAnswer => ({ ok: false, error });
const cellsOf = (result: MetricResult, row: string) =>
  new Map((result.split?.cells ?? []).filter((c) => c.row === row).map((c) => [c.column, c]));

/** The fields a point is broken down by: the card's own second breakdown first. People are never a group. Pure. */
export function pointFields(config: MetricConfig, fields: MetricFieldRegistry, rowKey: string): { keys: string[]; left: number } {
  const model = fields[config.field]!.model;
  const keys = Object.entries(fields)
    .filter(
      ([key, f]) =>
        f.model === model &&
        key !== rowKey &&
        f.groupable &&
        !f.restricted &&
        // Nor is a rating: "the people rated 1" is what is being protected (F5).
        !f.personal &&
        !f.grain &&
        (f.type === 'string' || f.type === 'enum') &&
        f.dimension !== 'employee' &&
        f.dimension !== 'manager',
    )
    .map(([key]) => key)
    .sort((a, b) => Number(b === config.splitBy) - Number(a === config.splitBy));
  return { keys: keys.slice(0, MAX_FIELDS), left: Math.max(0, keys.length - MAX_FIELDS) };
}

/** How far each group moved the number, largest first. Pure. */
export function partsOf(current: Side, previous: Side, basis: PointExplanation['basis']): PointPart[] {
  const total = (side: Side) => [...side.cells.values()].reduce((sum, c) => sum + (c.n ?? 0), 0);
  const [nowN, beforeN] = [total(current), total(previous)];
  // An average moves by its groups' distance from where it was, each weighed by its share of the records.
  const pull = (cell: Cell | undefined, n: number) =>
    cell && n ? ((cell.n ?? 0) / n) * (cell.value - (previous.value ?? 0)) : 0;
  return [...new Set([...current.cells.keys(), ...previous.cells.keys()])]
    .map((label) => {
      const now = current.cells.get(label);
      const before = previous.cells.get(label);
      const empty = basis === 'parts' ? 0 : null;
      // A group whose average has no values behind it has no average.
      const read = (c: Cell | undefined) => (!c || c.n === 0 ? empty : c.value);
      const [a, b] = [read(now), read(before)];
      const effect = basis === 'weighted' ? pull(now, nowN) - pull(before, beforeN) : a === null || b === null ? 0 : a - b;
      return { label, current: a, previous: b, effect: round2(effect) };
    })
    .filter((p) => p.effect !== 0)
    .sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect) || x.label.localeCompare(y.label));
}

/** Compares one bar or point of a card with the period before, as an ordinary member sees it. */
export async function explainPoint(
  organisationId: string,
  rawConfig: MetricConfig,
  label: string,
  fields: MetricFieldRegistry,
  dashboard?: DashboardFilters,
  now: Date = new Date(),
): Promise<PointAnswer> {
  const checked = validateMetricConfig(rawConfig, fields);
  if (!checked.ok) return fail(checked.error);
  const config: MetricConfig = { ...checked.config, comparison: undefined };
  const measured = checked.field;
  const rowKey = config.groupBy ?? (config.dimension ? dimensionFieldFor(measured.model, config.dimension, fields) : null);
  if (!rowKey) return fail('This card has no breakdown, so there is no single point to explain.');

  const run = (c: MetricConfig, splitBy?: string, filters = dashboard) =>
    executeMetric(organisationId, { ...c, splitBy }, fields, MEMBER_ACCESS, filters);

  const shown = await run(config);
  if (shown.error) return fail(shown.error);
  const at = shown.breakdown?.findIndex((b) => b.label === label) ?? -1;
  if (at < 0) return fail(`"${label}" is not on this card any more. Refresh the dashboard and try again.`);

  const { aggregation } = config;
  // With small groups left out, the ones shown no longer add up to the whole (F5).
  const personal = fieldsUsedBy(config).some((key) => fields[key]?.personal);
  const basis: PointExplanation['basis'] = personal
    ? 'own'
    : aggregation === 'count' || aggregation === 'sum'
      ? 'parts'
      : aggregation === 'average' || aggregation === 'rate'
        ? 'weighted'
        : 'own';
  const notes: string[] = personal ? [`Groups of fewer than ${MIN_GROUP_SIZE} people are not shown.`] : [];
  let currentPeriod: string;
  let previousPeriod: string;
  let previousValue: number | null;
  /** Both periods' groups by one field. */
  let sides: (field: string) => Promise<[Map<string, Cell>, Map<string, Cell>] | null>;

  if (shown.breakdownKind === 'time') {
    const before = shown.breakdown![at - 1];
    if (!before) return fail(`${label} is the first period on this card, so there is nothing earlier to compare it with. Choose an earlier start date.`);
    currentPeriod = label;
    previousPeriod = before.label;
    previousValue = before.value;
    notes.push(...unfinished(config, fields, rowKey, dashboard, label, before.label, now));
    sides = async (field) => {
      const r = await run(config, field);
      return r.error ? null : [cellsOf(r, label), cellsOf(r, before.label)];
    };
  } else if (measured.headcount) {
    // Headcount has no date field, but who joined and who left since then gives it as it was.
    const unsafe = ['employee.status', 'employee.startDate', 'employee.endDate'];
    if (config.filters.some((f) => unsafe.includes(f.field)) || dashboard?.filters?.some((f) => unsafe.includes(f.field)) || rowKey === 'employee.status') {
      return fail('This headcount depends on each person’s current status or dates, so Koora cannot tell what it was before.');
    }
    const from = dashboard?.from && dashboard.from < now ? dashboard.from : new Date(now.getTime() - 90 * DAY_MS);
    currentPeriod = 'today';
    previousPeriod = day(from);
    const others = dashboard && { departments: dashboard.departments, filters: dashboard.filters };
    const moves = (dateField: string, splitBy?: string) =>
      run(
        {
          ...config,
          field: 'employee.count',
          dateField,
          dateWindow: 'custom',
          dateFrom: new Date(from.getTime() + 1).toISOString(),
          dateTo: now.toISOString(),
        },
        splitBy,
        others,
      );
    const [joined, left] = await Promise.all([moves('employee.startDate'), moves('employee.endDate')]);
    const error = joined.error ?? left.error;
    if (error) return fail(error);
    const valueIn = (r: MetricResult) => r.breakdown?.find((b) => b.label === label)?.value ?? 0;
    previousValue = shown.breakdown![at]!.value - valueIn(joined) + valueIn(left);
    notes.push(`The earlier headcount is worked out from the people who joined and left since ${previousPeriod}. Moves between teams are not recorded, so they are not counted.`);
    sides = async (field) => {
      const [current, j, l] = await Promise.all([run(config, field), moves('employee.startDate', field), moves('employee.endDate', field)]);
      if (current.error || j.error || l.error) return null;
      const [nowCells, joinedCells, leftCells] = [current, j, l].map((r) => cellsOf(r, label)) as [Map<string, Cell>, Map<string, Cell>, Map<string, Cell>];
      const before = new Map<string, Cell>();
      for (const column of new Set([...nowCells.keys(), ...joinedCells.keys(), ...leftCells.keys()])) {
        const value = (nowCells.get(column)?.value ?? 0) - (joinedCells.get(column)?.value ?? 0) + (leftCells.get(column)?.value ?? 0);
        before.set(column, { row: label, column, value });
      }
      return [nowCells, before];
    };
  } else {
    if (!config.dateField && !config.denominator?.dateField) {
      return fail('This card has no date field, so Koora cannot tell what it was before. Edit the card and choose one to compare periods.');
    }
    const window = resolveMetricWindow(applyDashboardFilters(config, fields, dashboard).config);
    if (!window) return fail('This card covers all time, so there is no earlier period to compare with. Choose a period for the card or dates for the dashboard.');
    const length = window.end.getTime() - window.start.getTime();
    const earlier: MetricConfig = {
      ...config,
      dateWindow: 'custom',
      dateFrom: new Date(window.start.getTime() - length).toISOString(),
      // The card's own period starts where this one ends.
      dateTo: new Date(window.start.getTime() - 1).toISOString(),
    };
    const others = dashboard && { departments: dashboard.departments, filters: dashboard.filters };
    currentPeriod = `${day(window.start)} to ${day(window.end)}`;
    previousPeriod = `${day(new Date(window.start.getTime() - length))} to ${day(new Date(window.start.getTime() - 1))}`;
    const past = await run(earlier, undefined, others);
    if (past.error) return fail(past.error);
    previousValue = past.breakdown?.find((b) => b.label === label)?.value ?? (basis === 'parts' ? 0 : null);
    if (previousValue === null) return fail(`${label} has no records${personal ? ', or too few people to show,' : ''} from ${previousPeriod}, so there is nothing to compare it with.`);
    sides = async (field) => {
      const [current, previous] = await Promise.all([run(config, field), run(earlier, field, others)]);
      return current.error || previous.error ? null : [cellsOf(current, label), cellsOf(previous, label)];
    };
  }

  const value = shown.breakdown![at]!.value;
  const change = round2(value - previousValue);
  const explanation: PointExplanation = {
    label,
    current: value,
    previous: round2(previousValue),
    change,
    changePercent: previousValue === 0 ? null : round2((change / Math.abs(previousValue)) * 100),
    valueFormat: shown.valueFormat ?? 'number',
    currentPeriod,
    previousPeriod,
    basis,
    fields: [],
    notes,
  };

  const twoDatasets = aggregation === 'ratio' && fields[config.denominator!.field]!.model !== measured.model;
  if (twoDatasets) {
    notes.push('This number divides one dataset by another, so it cannot be broken down further.');
    return { ok: true, explanation };
  }

  const { keys, left } = pointFields(config, fields, rowKey);
  // One field at a time: each reads the records again, and the database serves everyone else too.
  for (const key of keys) {
    const both = await sides(key);
    if (!both) continue;
    const [now_, before] = both;
    const values = new Set([...now_.keys(), ...before.keys()]);
    // One value explains nothing, and a value per record is a name or a number, not a group.
    if (values.size < 2 || values.size > MAX_VALUES) continue;
    if (aggregation === 'count' && values.size > 3 && [...now_.values(), ...before.values()].every((c) => c.value <= 1)) continue;
    const parts = partsOf({ value, cells: now_ }, { value: previousValue, cells: before }, basis);
    if (!parts.length) continue;
    const filterKey = filterKeyFor(key, fields);
    explanation.fields.push({
      field: key,
      label: fields[key]!.label,
      parts: parts.slice(0, ROWS_PER_FIELD),
      more: Math.max(0, parts.length - ROWS_PER_FIELD),
      ...(filterKey ? { filterKey } : {}),
    });
  }
  // The field whose top group moved the number most comes first.
  explanation.fields.sort((a, b) => Math.abs(b.parts[0]!.effect) - Math.abs(a.parts[0]!.effect));
  if (left) notes.push(`${left} more ${left === 1 ? 'field was' : 'fields were'} not checked.`);
  return { ok: true, explanation };
}

/** Says when either period is cut short by the card's dates or by today, since part of a month looks like a fall. */
function unfinished(
  config: MetricConfig,
  fields: MetricFieldRegistry,
  rowKey: string,
  dashboard: DashboardFilters | undefined,
  label: string,
  before: string,
  now: Date,
): string[] {
  const grain = config.dateLevel ?? fields[rowKey]!.grain ?? (config.dimension === 'month' ? 'month' : undefined);
  if (!grain || grain === 'day') return [];
  const inside = (date: Date, step: number, period: string) =>
    periodLabel(date, grain) === period && periodLabel(new Date(date.getTime() + step), grain) === period;
  const notes: string[] = [];
  const applied = applyDashboardFilters(config, fields, dashboard).config;
  const window = applied.dateField === rowKey ? resolveMetricWindow(applied) : null;
  if (window && inside(window.start, -DAY_MS, before)) {
    notes.push(`The card's dates start part way through ${before}, so ${before} is not complete.`);
  }
  if (periodLabel(now, grain) === label) notes.push(`${label} is not over yet, so it may still change.`);
  else if (window && window.end < now && inside(window.end, DAY_MS, label)) {
    notes.push(`The card's dates end part way through ${label}, so ${label} is not complete.`);
  }
  return notes;
}

/** What the AI is told: the numbers above and nothing else. Pure. */
export function pointPrompt(title: string, point: PointExplanation): string {
  const show = (v: number | null) => (v === null ? 'no records' : formatVisualValue(v, point.valueFormat));
  const signed = (v: number) =>
    `${v > 0 ? '+' : v < 0 ? '-' : ''}${point.valueFormat === 'percent' ? `${Math.abs(v)} percentage points` : formatVisualValue(Math.abs(v), point.valueFormat)}`;
  const lines = [
    `Metric: "${title}"`,
    `Point: ${point.label}`,
    `Now (${point.currentPeriod}): ${show(point.current)}`,
    `Before (${point.previousPeriod}): ${show(point.previous)}`,
    `Change: ${signed(point.change)}${point.changePercent === null ? '' : ` (${point.changePercent}%)`}`,
    ...point.fields.map(
      (f) =>
        `By ${f.label}: ${f.parts
          .map((p) => `${p.label}: ${show(p.previous)} to ${show(p.current)}${point.basis === 'weighted' ? `, moved the result by ${signed(p.effect)}` : `, ${signed(p.effect)}`}`)
          .join('; ')}`,
    ),
    ...point.notes.map((n) => `Note: ${n}`),
  ];
  return `You are an analytics assistant for Koora, a people analytics platform.
A user clicked one point on a chart and asked what changed. Koora worked out these numbers:

${lines.join('\n')}

Write 2-4 plain sentences for a senior HR leader:
- Start with the change, then name the groups that account for most of it, with their numbers
- Use only the numbers above. Do not add numbers up or work out new ones
- The numbers show where the change is, not why it happened. Do not guess at causes
- Each "By" line splits the same change a different way, so never add groups from different lines together${point.basis === 'own' ? "\n- The groups' changes do not add up to the total, so do not call them a share of it" : ''}
- If nothing changed, or there are no "By" lines, say so
- Mention a note if it affects how far the change can be trusted`;
}
