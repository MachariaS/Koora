import { prisma } from '@koora/db';
import { buildHiringReport } from './hiringReport';
import { shiftPeriod, type ReportCadence, type ReportPeriod } from './reportPeriods';

// ── Reports ──────────────────────────────────────────────────────────────────
// Fixed-layout reports for one calendar period: a weekly hiring report, a
// monthly workforce report and a quarterly board pack. Every figure is computed
// with the same rules as the built-in cards, so the sections of a report always
// agree with each other. Counts and job titles only, never people's names.

export * from './reportPeriods';

export const REPORT_KEYS = ['weekly-hiring', 'monthly-workforce', 'quarterly-board'] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];

export interface ReportDefinition {
  key: ReportKey;
  title: string;
  description: string;
  cadence: ReportCadence;
  /** How many periods the trend shows. */
  trendLength: number;
}

export const REPORTS: Record<ReportKey, ReportDefinition> = {
  'weekly-hiring': {
    key: 'weekly-hiring',
    title: 'Weekly hiring report',
    description: 'Open roles, new applications, candidates at each stage, offers and roles filled for one week, next to the week before.',
    cadence: 'week',
    trendLength: 0,
  },
  'monthly-workforce': {
    key: 'monthly-workforce',
    title: 'Monthly workforce report',
    description: 'Headcount, hires, leavers and hiring for one month, next to the month before.',
    cadence: 'month',
    trendLength: 12,
  },
  'quarterly-board': {
    key: 'quarterly-board',
    title: 'Quarterly board pack',
    description: 'The quarter for a board: growth, 12-month attrition, workforce mix and hiring.',
    cadence: 'quarter',
    trendLength: 8,
  },
};

export function isReportKey(value: string): value is ReportKey {
  return (REPORT_KEYS as readonly string[]).includes(value);
}

/** Whether the organisation has the records a report is built from. */
export async function hasReportData(organisationId: string, key: ReportKey): Promise<boolean> {
  const where = { organisationId };
  return (key === 'weekly-hiring' ? await prisma.pipelineRole.count({ where }) : await prisma.employee.count({ where })) > 0;
}

// ── Report data ──────────────────────────────────────────────────────────────

export interface ReportFigure {
  key:
    | 'headcount' | 'hires' | 'leavers' | 'attrition' | 'attrition12m' | 'rolesFilled' | 'timeToFill' | 'offerAcceptance'
    | 'openRoles' | 'newApplications' | 'activeCandidates' | 'rolesWithoutCandidates' | 'offersMade' | 'offersAccepted';
  label: string;
  format: 'number' | 'percent' | 'days';
  /** Null when there is nothing to measure, e.g. no offers in the period. */
  value: number | null;
  previous: number | null;
  /** It describes a moment, such as open roles, and is compared with a week earlier rather than with a period. */
  moment?: boolean;
  /** How it is calculated, in a sentence or two. */
  formula: string;
}

export interface ReportDepartment {
  department: string;
  opening: number;
  hires: number;
  leavers: number;
  closing: number;
  attrition: number | null;
}

interface ReportBase {
  title: string;
  cadence: ReportCadence;
  period: ReportPeriod;
  previousLabel: string;
  /** True while the period is still running; figures are then up to `asOf`. */
  inProgress: boolean;
  asOf: Date;
  figures: ReportFigure[];
  notes: string[];
}

export interface WorkforceReport extends ReportBase {
  key: Exclude<ReportKey, 'weekly-hiring'>;
  opening: number;
  closing: number;
  trend: Array<{ label: string; headcount: number; hires: number; leavers: number }>;
  departments: ReportDepartment[];
  /** Headcount at the end of the period, largest first. */
  mix: { location: Array<{ label: string; count: number }>; employmentType: Array<{ label: string; count: number }> };
  openRoles: number;
  /** People the open roles hire, a role hiring one unless it says more (K3). Missing in reports saved before it. */
  openPositions?: number;
}

/** An open role in the weekly hiring report. */
export interface ReportRole {
  title: string;
  department: string | null;
  positions: number;
  daysOpen: number | null;
  /** Null, like `active`, when the organisation has no applications to count. */
  newApplications: number | null;
  active: number | null;
}

export interface HiringReport extends ReportBase {
  key: 'weekly-hiring';
  hiring: {
    /** When open roles and candidates were counted, by the clock where the report is read, like the period. */
    countedAt: Date;
    /** The moment a week earlier they are compared with. Null when Koora had not kept them by then. */
    comparedAt: Date | null;
    openPositions: number | null;
    /** From first to last, with any stage that had candidates a week earlier. */
    stages: Array<{ stage: string; count: number; previous: number | null }> | null;
    /** Those without candidates first. Null for a past week: only its totals are kept. */
    roles: ReportRole[] | null;
  };
}

export type ReportData = WorkforceReport | HiringReport;

interface Person {
  startDate: Date | null;
  endDate: Date | null;
  department: string | null;
  location: string | null;
  employmentType: string | null;
}

const EMPTY_LABEL = 'Not recorded';

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function employedOn(p: Person, at: Date): boolean {
  return p.startDate !== null && p.startDate <= at && (p.endDate === null || p.endDate > at);
}

const within = (d: Date | null, from: Date, to: Date): boolean => d !== null && d >= from && d <= to;

/** Headcount movement over a window. The window's opening headcount is the one just before it starts. Pure. */
export function workforceMovement(people: Person[], from: Date, to: Date) {
  const before = new Date(from.getTime() - 1);
  const opening = people.filter((p) => employedOn(p, before)).length;
  const closing = people.filter((p) => employedOn(p, to)).length;
  const hires = people.filter((p) => within(p.startDate, from, to)).length;
  const leavers = people.filter((p) => within(p.endDate, from, to)).length;
  // The same rule as the Attrition Rate card: headcount on the first and the last day, averaged.
  const average = (people.filter((p) => employedOn(p, from)).length + closing) / 2;
  return { opening, closing, hires, leavers, attrition: average > 0 ? round1((leavers / average) * 100) : null };
}

function countBy(people: Person[], key: 'department' | 'location' | 'employmentType'): Array<{ label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const p of people) {
    const label = p[key]?.trim() || EMPTY_LABEL;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => Number(a.label === EMPTY_LABEL) - Number(b.label === EMPTY_LABEL) || b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Builds one report for one organisation. `now` is the clock where the report
 * is read, which says whether the period has ended; `at` is the moment itself.
 */
export function buildReport(organisationId: string, key: 'weekly-hiring', period: ReportPeriod, now?: Date, at?: Date): Promise<HiringReport>;
export function buildReport(organisationId: string, key: WorkforceReport['key'], period: ReportPeriod, now?: Date, at?: Date): Promise<WorkforceReport>;
export function buildReport(organisationId: string, key: ReportKey, period: ReportPeriod, now?: Date, at?: Date): Promise<ReportData>;
export async function buildReport(organisationId: string, key: ReportKey, period: ReportPeriod, now: Date = new Date(), at: Date = new Date()): Promise<ReportData> {
  const { title, cadence } = REPORTS[key];
  if (key === 'weekly-hiring') return buildHiringReport(organisationId, { key, title, cadence }, period, now, at);
  return buildWorkforceReport(organisationId, key, period, now);
}

async function buildWorkforceReport(organisationId: string, key: WorkforceReport['key'], period: ReportPeriod, now: Date): Promise<WorkforceReport> {
  const { title, cadence, trendLength } = REPORTS[key];
  const previous = shiftPeriod(cadence, period, -1);
  const end = (p: ReportPeriod): Date => (p.to > now ? now : p.to);
  const asOf = end(period);

  const people: Person[] = await prisma.employee.findMany({
    where: { organisationId },
    select: { startDate: true, endDate: true, department: true, location: true, employmentType: true },
  });
  const filled = await prisma.pipelineRole.findMany({
    where: { organisationId, status: 'FILLED', filledAt: { gte: previous.from, lte: asOf } },
    select: { openedAt: true, filledAt: true },
  });
  const offers = await prisma.offer.findMany({
    where: { organisationId, extendedAt: { gte: previous.from, lte: asOf } },
    select: { status: true, extendedAt: true },
  });
  const open = await prisma.pipelineRole.aggregate({ where: { organisationId, status: 'OPEN' }, _count: { id: true }, _sum: { openings: true } });
  const openRoles = open._count.id;
  const openPositions = open._sum.openings ?? 0;

  const movement = workforceMovement(people, period.from, asOf);
  const before = workforceMovement(people, previous.from, previous.to);

  const hiring = (p: ReportPeriod) => {
    const roles = filled.filter((r) => within(r.filledAt, p.from, end(p)));
    const days = roles.flatMap((r) => (r.openedAt ? [Math.floor((r.filledAt!.getTime() - r.openedAt.getTime()) / 86_400_000)] : []));
    const made = offers.filter((o) => within(o.extendedAt, p.from, end(p)));
    return {
      rolesFilled: roles.length,
      timeToFill: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
      offerAcceptance: made.length ? round1((made.filter((o) => o.status === 'ACCEPTED').length / made.length) * 100) : null,
    };
  };
  const nowHiring = hiring(period);
  const thenHiring = hiring(previous);

  const yearBefore = (d: Date) => new Date(d.getFullYear() - 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  const rolling = (to: Date) => workforceMovement(people, yearBefore(to), to).attrition;

  const figures: ReportFigure[] = [
    { key: 'headcount', label: 'Headcount', format: 'number', value: movement.closing, previous: before.closing, formula: 'People who had started and not left at the end of the period. People on leave count.' },
    { key: 'hires', label: 'Hires', format: 'number', value: movement.hires, previous: before.hires, formula: 'People whose start date falls in the period.' },
    { key: 'leavers', label: 'Leavers', format: 'number', value: movement.leavers, previous: before.leavers, formula: 'People whose end date falls in the period.' },
    key === 'quarterly-board'
      ? { key: 'attrition12m', label: '12-month attrition', format: 'percent', value: rolling(asOf), previous: rolling(previous.to), formula: 'Leavers in the 12 months to the end of the period, divided by the average of headcount at the start and end of those months, × 100.' }
      : { key: 'attrition', label: 'Attrition', format: 'percent', value: movement.attrition, previous: before.attrition, formula: 'Leavers in the period, divided by the average of headcount at its start and end, × 100. Not annualised.' },
    { key: 'rolesFilled', label: 'Roles filled', format: 'number', value: nowHiring.rolesFilled, previous: thenHiring.rolesFilled, formula: 'Roles marked filled in the period.' },
    { key: 'timeToFill', label: 'Time to fill', format: 'days', value: nowHiring.timeToFill, previous: thenHiring.timeToFill, formula: 'Average whole days from opening to filled, for roles filled in the period that have an opening date.' },
    { key: 'offerAcceptance', label: 'Offer acceptance', format: 'percent', value: nowHiring.offerAcceptance, previous: thenHiring.offerAcceptance, formula: 'Offers accepted, divided by all offers extended in the period, × 100.' },
  ];

  const trend = Array.from({ length: trendLength }, (_, i) => {
    const p = shiftPeriod(cadence, period, i - trendLength + 1);
    const m = workforceMovement(people, p.from, end(p));
    return {
      label: cadence === 'month' ? p.from.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) : p.label,
      headcount: m.closing,
      hires: m.hires,
      leavers: m.leavers,
    };
  });

  const departments = countBy(people, 'department')
    .map(({ label }) => {
      const m = workforceMovement(people.filter((p) => (p.department?.trim() || EMPTY_LABEL) === label), period.from, asOf);
      return { department: label, opening: m.opening, hires: m.hires, leavers: m.leavers, closing: m.closing, attrition: m.attrition };
    })
    .filter((d) => d.opening || d.closing || d.hires || d.leavers)
    .sort((a, b) => Number(a.department === EMPTY_LABEL) - Number(b.department === EMPTY_LABEL) || b.closing - a.closing || a.department.localeCompare(b.department));

  const inPost = people.filter((p) => employedOn(p, asOf));
  const notes: string[] = [];
  const undated = people.filter((p) => p.startDate === null).length;
  if (undated) {
    notes.push(
      `${undated.toLocaleString('en-US')} ${undated === 1 ? 'person has' : 'people have'} no start date, so they are not in headcount or hires. Those with an end date still count as leavers.`,
    );
  }
  if (movement.opening + movement.hires - movement.leavers !== movement.closing && !undated) {
    notes.push('Opening headcount plus hires minus leavers does not equal closing headcount. Some records have an end date before their start date.');
  }

  return {
    key,
    title,
    cadence,
    period,
    previousLabel: previous.label,
    inProgress: period.to > now,
    asOf,
    opening: movement.opening,
    closing: movement.closing,
    figures,
    trend,
    departments,
    mix: { location: countBy(inPost, 'location'), employmentType: countBy(inPost, 'employmentType') },
    openRoles,
    openPositions,
    notes,
  };
}
