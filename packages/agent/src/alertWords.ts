// An alert in words (A1): what happened, what was usual, and how Koora
// decided it was worth saying. Every number comes from the check itself. No
// one is named. Pure.

import { describeFilter, describePart, humanValue, modelLabelFor, valueFormatOf, type Direction, type Finding, type MetricFieldRegistry, type Watch, type WatchGroup } from '@koora/analytics';
import { formatVisualValue } from './visual';

export interface AlertContent {
  title: string;
  /** What was usual, and how large the group is. */
  detail: string;
  /** How unusual it is. */
  why: string;
  /** What was counted. */
  source: string;
  format: 'number' | 'percent' | 'currency';
  direction: Direction;
  /** The months before, oldest first, and then the month itself, as YYYY-MM. */
  months: Array<{ month: string; value: number }>;
  /** What to read again to list the records it counted. */
  watch: Watch;
  group: WatchGroup | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "December 2026". Months are numbered as in watch.ts. */
export const monthName = (month: number): string => `${MONTHS[month % 12]} ${Math.floor(month / 12)}`;
export const monthKey = (month: number): string => `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}`;

/** Things that happen: "1 role was opened", "3 people have left so far", "Nobody joined". */
const EVENTS: Record<string, { one: string; many: string; none: string; was: string; were: string; soFar: string }> = {
  hires: { one: 'person', many: 'people', none: 'Nobody', was: 'joined', were: 'joined', soFar: 'have joined' },
  leavers: { one: 'person', many: 'people', none: 'Nobody', was: 'left', were: 'left', soFar: 'have left' },
  'pipelineRole.openedAt': { one: 'role', many: 'roles', none: 'No roles', was: 'was opened', were: 'were opened', soFar: 'have been opened' },
  'pipelineRole.filledAt': { one: 'role', many: 'roles', none: 'No roles', was: 'was filled', were: 'were filled', soFar: 'have been filled' },
  'application.appliedAt': { one: 'application', many: 'applications', none: 'No applications', was: 'came in', were: 'came in', soFar: 'have come in' },
  'offer.extendedAt': { one: 'offer', many: 'offers', none: 'No offers', was: 'was made', were: 'were made', soFar: 'have been made' },
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

const groupName = (group: WatchGroup, fields: MetricFieldRegistry) => (fields[group.field]?.type === 'enum' ? humanValue(group.value) : group.value);

function titleOf(f: Finding, name: string, show: (n: number) => string, fields: MetricFieldRegistry): string {
  const { watch, group } = f;
  const when = `${f.soFar ? 'so far ' : ''}in ${monthName(f.month)}`;
  const who = group && groupName(group, fields);
  const words = EVENTS[watch.event ?? (watch.aggregation === 'count' ? watch.dateField : '')];
  if (!words) return `${name}${who ? `, ${who}` : ''}: ${show(f.value)} ${when}`;

  const single = f.value === 1;
  const subject = f.value === 0 ? words.none : `${show(f.value)} ${single ? words.one : words.many}`;
  const verb = f.soFar ? words.soFar : single ? words.was : words.were;
  const field = group ? fields[group.field] : undefined;
  let sentence = `${subject} ${verb} ${when}`;
  if (field?.dimension === 'department') sentence = `${subject} ${verb} ${watch.event ? who : `in ${who}`} ${when}`;
  else if (field?.dimension === 'location') sentence = `${subject} in ${who} ${verb} ${when}`;
  else if (field) sentence += ` (${field.label}: ${who})`;
  // A card that counts only some of them says which in its own name.
  return watch.filters.length ? `${name}: ${sentence}` : sentence;
}

function detailOf(f: Finding, show: (n: number) => string, fields: MetricFieldRegistry): string {
  const { watch, group, verdict } = f;
  const { former, usual, compared } = verdict;
  const high = verdict.direction === 'high';
  const level = watch.figure === 'level';
  const limit = level ? (high ? 'above' : 'below') : high ? 'more than' : watch.figure === 'count' ? 'fewer than' : 'less than';
  const often = show(usual) === show(former) ? '' : `, and usually ${usual === 0 && !level ? 'none' : `about ${show(usual)}`}`;
  const before = high && former === 0 && !level ? `None in the ${compared} months before.` : `In the ${compared} months before, never ${limit} ${show(former)}${level ? '' : ' in a month'}${often}.`;
  if (f.people === undefined) return before;

  const people = plural(f.people, 'person', 'people');
  const size =
    group && fields[group.field]?.dimension
      ? `${groupName(group, fields)} had ${people}`
      : group
        ? `This group had ${people}`
        : watch.filters.length
          ? `This card counted ${people}`
          : f.people === 1 ? 'There was 1 person' : `There were ${people}`;
  return `${before} ${size} when the month began.`;
}

/** "about 1 month in 7,200": no finer than the estimate is. */
function oneIn(chance: number): string {
  const n = 1 / chance;
  if (n >= 100_000) return 'fewer than 1 month in 100,000';
  const step = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return `about 1 month in ${(Math.round(n / step) * step).toLocaleString('en-GB')}`;
}

function sourceOf({ watch, group, month }: Finding, fields: MetricFieldRegistry): string {
  const filters = group ? [...watch.filters, { field: group.field, operator: 'equals' as const, value: group.value }] : watch.filters;
  const where = (list: typeof filters) => list.map((x) => describeFilter(x, fields)).join(' and ');
  const rows = modelLabelFor(watch.model, fields).toLowerCase();
  const what =
    watch.aggregation === 'rate'
      ? `Share of ${rows}${filters.length ? ` where ${where(filters)}` : ''} for which ${where(watch.rateFilters) || 'anything is recorded'}`
      : capital(describePart(watch.aggregation, watch.field, filters, fields));
  const date = fields[watch.dateField]!.label.toLowerCase();
  return `${what}, with ${/^[aeiou]/.test(date) ? 'an' : 'a'} ${date} in ${monthName(month)}.`;
}

/** Words a finding. `name` is the title of a card that shows the number, and `limit` how rare a month had to be. */
export function wordAlert(f: Finding, name: string, limit: number, fields: MetricFieldRegistry): AlertContent {
  const format = valueFormatOf(fields[f.watch.field]!, f.watch.aggregation);
  const show = (n: number) => formatVisualValue(n, format);
  return {
    title: titleOf(f, name, show, fields),
    detail: detailOf(f, show, fields),
    why: `If nothing had changed, ${oneIn(f.verdict.chance)} would look like this. Koora raises an alert when it is fewer than 1 in ${Math.round(1 / limit).toLocaleString('en-GB')}.`,
    source: sourceOf(f, fields),
    format,
    direction: f.verdict.direction,
    months: f.months.map((m) => ({ month: monthKey(m.month), value: Math.round(m.value * 100) / 100 })),
    watch: f.watch,
    group: f.group,
  };
}
