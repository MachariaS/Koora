// How headcount moves (F11 step 2): from one month to the next through hires
// and leavers, and how many of each quarter's hires are still here. Pure, so
// the numbers can be checked without a database; index.ts reads the people.

export interface Tenure {
  startDate: Date | null;
  endDate: Date | null;
}

/** One month of the headcount bridge: the level at its end, and what moved it there. */
export interface FlowMonth {
  month: string;
  /** Headcount at the end of the month before. */
  start: number;
  hires: number;
  /** Everyone counted at the start or hired this month who is not counted at its end. */
  leavers: number;
  /** Headcount at the end of the month. */
  end: number;
  /** Leavers as a share of the average headcount over the month, in %; null when nobody was employed. */
  attritionRate: number | null;
}

/** The smallest group whose figures Koora shows, so no one person's leaving can be read from a share. */
export const MIN_GROUP_SIZE = 5;

const endOfMonth = (year: number, month: number) => new Date(year, month + 1, 0, 23, 59, 59, 999);
const monthLabel = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

/** Counted on `asOf`: started by then and not yet gone. The same rule as the headcount trend. */
const employedOn = (t: Tenure, asOf: Date) => t.startDate !== null && t.startDate <= asOf && (t.endDate === null || t.endDate > asOf);

/**
 * The last `months` months, each from the headcount at the end of the month
 * before to the headcount at its own end. Leavers are worked out from the two
 * levels and the hires, so every month adds up exactly, even where a record's
 * dates contradict each other.
 */
export function headcountFlow(people: readonly Tenure[], months: number, until: Date): FlowMonth[] {
  const out: FlowMonth[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const before = endOfMonth(until.getFullYear(), until.getMonth() - i - 1);
    const after = endOfMonth(until.getFullYear(), until.getMonth() - i);
    let start = 0;
    let end = 0;
    let hires = 0;
    for (const p of people) {
      if (employedOn(p, before)) start++;
      if (employedOn(p, after)) end++;
      if (p.startDate && p.startDate > before && p.startDate <= after) hires++;
    }
    const leavers = start + hires - end;
    const average = (start + end) / 2;
    out.push({
      month: monthLabel(after),
      start,
      hires,
      leavers,
      end,
      attritionRate: average > 0 ? Math.round((leavers / average) * 1000) / 10 : null,
    });
  }
  return out;
}

export interface Cohort {
  /** The quarter or year they were hired in, e.g. "Q1 2026" or "2026". */
  label: string;
  /** How many were hired then. */
  size: number;
  /**
   * The share still employed at the end of each period after hiring, in %,
   * starting with the period they joined. The period still running is
   * measured today. Null for every value when the cohort is too small to show.
   */
  retained: Array<number | null>;
  /** Fewer than MIN_GROUP_SIZE hires, so only the count is shown. */
  hidden: boolean;
}

export type CohortUnit = 'quarter' | 'year';

/** Hires of each of the last `count` quarters or years, and how many of them are still here at the end of each one since. */
export function retentionCohorts(people: readonly Tenure[], count: number, today: Date, unit: CohortUnit = 'quarter'): Cohort[] {
  const perYear = unit === 'quarter' ? 4 : 1;
  const months = 12 / perYear;
  const indexOf = (d: Date) => d.getFullYear() * perYear + Math.floor(d.getMonth() / months);
  const current = indexOf(today);
  const periodEnd = (index: number) => new Date(Math.floor(index / perYear), (index % perYear) * months + months, 0, 23, 59, 59, 999);
  const label = (index: number) => (unit === 'quarter' ? `Q${(index % 4) + 1} ${Math.floor(index / 4)}` : String(index));
  const out: Cohort[] = [];
  for (let q = current - count + 1; q <= current; q++) {
    const members = people.filter((p) => p.startDate && indexOf(p.startDate) === q);
    const hidden = members.length < MIN_GROUP_SIZE;
    const retained: Array<number | null> = [];
    for (let k = q; k <= current; k++) {
      const checkpoint = k === current ? today : periodEnd(k);
      const still = members.filter((p) => p.endDate === null || p.endDate > checkpoint).length;
      retained.push(hidden || !members.length ? null : Math.round((still / members.length) * 100));
    }
    out.push({ label: label(q), size: members.length, retained, hidden });
  }
  return out;
}

export interface Cohorts {
  unit: CohortUnit;
  cohorts: Cohort[];
}

/**
 * Quarters when most of them have enough hires to show, otherwise years, so a
 * small organisation still sees its retention: the last 8 quarters or 5 years.
 */
export function chooseCohorts(people: readonly Tenure[], today: Date): Cohorts {
  const quarters = retentionCohorts(people, 8, today, 'quarter');
  const hiring = quarters.filter((c) => c.size > 0);
  const shown = hiring.filter((c) => !c.hidden);
  if (hiring.length && shown.length * 2 >= hiring.length) return { unit: 'quarter', cohorts: quarters };
  return { unit: 'year', cohorts: retentionCohorts(people, 5, today, 'year') };
}
