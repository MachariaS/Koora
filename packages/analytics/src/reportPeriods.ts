// The week, month or quarter a report covers. Pure: no database, so the pages
// and the worker share one set of rules.

export type ReportCadence = 'week' | 'month' | 'quarter';

export interface ReportPeriod {
  /** "2026-11", "2026-Q4", or the day a week starts: "2026-12-21". */
  key: string;
  label: string;
  from: Date;
  /** The last moment of the period, even when it has not ended. */
  to: Date;
}

/** Monday: the day a week starts unless the organisation chose another. */
export const DEFAULT_WEEK_START = 1;

/** 1 = Monday … 7 = Sunday. */
export const weekdayOf = (date: Date): number => date.getDay() || 7;

const two = (n: number) => String(n).padStart(2, '0');

/** The seven days from a date. */
function weekFrom(year: number, month: number, day: number): ReportPeriod {
  const from = new Date(year, month, day);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6, 23, 59, 59, 999);
  const name = (d: Date) => d.toLocaleDateString('en-GB', { month: 'long' });
  const [y, end] = [from.getFullYear(), to.getFullYear()];
  // Only what differs is repeated: "21–27 December 2026", "28 December 2026 – 3 January 2027".
  const start =
    y !== end ? `${from.getDate()} ${name(from)} ${y} – ` : from.getMonth() !== to.getMonth() ? `${from.getDate()} ${name(from)} – ` : `${from.getDate()}–`;
  return {
    key: `${y}-${two(from.getMonth() + 1)}-${two(from.getDate())}`,
    label: `${start}${to.getDate()} ${name(to)} ${end}`,
    from,
    to,
  };
}

function periodAt(cadence: 'month' | 'quarter', year: number, index: number): ReportPeriod {
  const size = cadence === 'month' ? 1 : 3;
  const from = new Date(year, index * size, 1);
  const to = new Date(year, index * size + size, 0, 23, 59, 59, 999);
  const y = from.getFullYear();
  if (cadence === 'month') {
    return {
      key: `${y}-${two(from.getMonth() + 1)}`,
      label: from.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      from,
      to,
    };
  }
  const q = from.getMonth() / 3 + 1;
  return { key: `${y}-Q${q}`, label: `Q${q} ${y}`, from, to };
}

function indexOf(cadence: 'month' | 'quarter', date: Date): number {
  return cadence === 'month' ? date.getMonth() : Math.floor(date.getMonth() / 3);
}

/** The period a date falls in. */
function periodOf(cadence: ReportCadence, date: Date, weekStart: number): ReportPeriod {
  if (cadence !== 'week') return periodAt(cadence, date.getFullYear(), indexOf(cadence, date));
  return weekFrom(date.getFullYear(), date.getMonth(), date.getDate() - ((weekdayOf(date) - weekStart + 7) % 7));
}

/** The period `offset` away from this one, e.g. -1 for the one before. Pure. */
export function shiftPeriod(cadence: ReportCadence, period: ReportPeriod, offset: number): ReportPeriod {
  const { from } = period;
  if (cadence === 'week') return weekFrom(from.getFullYear(), from.getMonth(), from.getDate() + offset * 7);
  return periodAt(cadence, from.getFullYear(), indexOf(cadence, from) + offset);
}

/**
 * Reads a period key. Null when it is malformed or has not started. A week may
 * start on any day: its key says which, so an old link still opens the same
 * seven days after the organisation moves the start of its week. Pure.
 */
export function parseReportPeriod(cadence: ReportCadence, key: string, now: Date = new Date()): ReportPeriod | null {
  const pattern = { week: /^(\d{4})-(\d{2})-(\d{2})$/, month: /^(\d{4})-(0[1-9]|1[0-2])$/, quarter: /^(\d{4})-Q([1-4])$/ }[cadence];
  const match = pattern.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  if (year < 1970) return null;
  const period = cadence === 'week' ? weekFrom(year, Number(match[2]) - 1, Number(match[3])) : periodAt(cadence, year, Number(match[2]) - 1);
  // 30 February would otherwise become 2 March.
  return period.key === key && period.from <= now ? period : null;
}

/** The current period and those before it, newest first. Pure. */
export function listReportPeriods(cadence: ReportCadence, count: number, now: Date = new Date(), weekStart = DEFAULT_WEEK_START): ReportPeriod[] {
  const current = periodOf(cadence, now, weekStart);
  return Array.from({ length: count }, (_, i) => shiftPeriod(cadence, current, -i));
}

/** The last period that has ended. Pure. */
export function latestCompletePeriod(cadence: ReportCadence, now: Date = new Date(), weekStart = DEFAULT_WEEK_START): ReportPeriod {
  return listReportPeriods(cadence, 2, now, weekStart)[1]!;
}
