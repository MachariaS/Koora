import { prisma } from '@koora/db';
import { buildFilterScope, type FilterScope } from './filters';
import type { CoreModel } from './metrics';
import { chooseCohorts, headcountFlow, type Cohorts, type FlowMonth } from './flow';

// ── Shared types ──────────────────────────────────────────────────────────────

export interface TrendPoint {
  month: string;
  count: number;
}

export interface DeptPoint {
  department: string;
  count: number;
}

export interface FunnelPoint {
  stage: string;
  count: number;
}

export interface MonthlyHAPoint {
  month: string;
  hires: number;
  departures: number;
}

export interface DeptAttritionPoint {
  department: string;
  rate: number;
}

export interface BreakdownPoint {
  label: string;
  count: number;
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function endOfMonth(year: number, month: number): Date {
  return new Date(year, month + 1, 0, 23, 59, 59, 999);
}

function startOfMonth(year: number, month: number): Date {
  return new Date(year, month, 1, 0, 0, 0, 0);
}

function monthLabel(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** One department, several, a set of dashboard filters, or none for the whole organisation. */
export type Departments = string | readonly string[] | FilterScope | undefined;

/** The filters as conditions on one record type. Under AND, so they only narrow the query they join. */
function narrow(filters: Departments, model: CoreModel): { AND?: Array<Record<string, unknown>> } {
  if (filters === undefined) return {};
  const scope =
    typeof filters === 'string' ? buildFilterScope([filters]) : 'clauses' in filters ? filters : buildFilterScope(filters);
  const clauses = scope.clauses(model);
  return clauses.length ? { AND: clauses } : {};
}

// ── a) getHeadcount ───────────────────────────────────────────────────────────
// Count employees who were active on `asOf` date: started before asOf and
// either have no end date or ended after asOf.

export async function getHeadcount(
  organisationId: string,
  asOf: Date = new Date(),
  departments?: Departments,
): Promise<number> {
  return prisma.employee.count({
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      startDate: { lte: asOf },
      OR: [{ endDate: null }, { endDate: { gt: asOf } }],
    },
  });
}

// ── b) getHeadcountTrend ──────────────────────────────────────────────────────
// Single query: fetch all employees whose tenure overlaps the window, then
// calculate headcount at each month-end (the last month is `until`'s) in-memory — O(1) queries regardless
// of how many months are requested.

export async function getHeadcountTrend(
  organisationId: string,
  months: number,
  departments?: Departments,
  until: Date = new Date(),
): Promise<TrendPoint[]> {
  const now = until;

  const employees = await prisma.employee.findMany({
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      startDate: { not: null, lte: endOfMonth(now.getFullYear(), now.getMonth()) },
    },
    select: { startDate: true, endDate: true },
  });

  const results: TrendPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const asOf = endOfMonth(now.getFullYear(), now.getMonth() - i);
    const count = employees.filter(
      (e) =>
        e.startDate !== null &&
        e.startDate <= asOf &&
        (e.endDate === null || e.endDate > asOf),
    ).length;
    results.push({ month: monthLabel(asOf), count });
  }

  return results;
}

// ── c) getAttritionRate ───────────────────────────────────────────────────────

export async function getAttritionRate(
  organisationId: string,
  fromDate: Date,
  toDate: Date,
  departments?: Departments,
): Promise<number> {
  const departures = await prisma.employee.count({
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      endDate: { gte: fromDate, lte: toDate },
    },
  });

  const [startCount, endCount] = await Promise.all([
    getHeadcount(organisationId, fromDate, departments),
    getHeadcount(organisationId, toDate, departments),
  ]);

  const avgHeadcount = (startCount + endCount) / 2;
  if (avgHeadcount === 0) return 0;

  return round2((departures / avgHeadcount) * 100);
}

// ── d) getHiresByPeriod ───────────────────────────────────────────────────────

export async function getHiresByPeriod(
  organisationId: string,
  fromDate: Date,
  toDate: Date,
  departments?: Departments,
): Promise<number> {
  return prisma.employee.count({
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      startDate: { gte: fromDate, lte: toDate },
    },
  });
}

// ── e) getTimeToFill ──────────────────────────────────────────────────────────

// Roles filled in the period, or in the last 90 days when no period is given.
// Null when none were: there is nothing to average, which is not 0 days (K7).

export async function getTimeToFill(
  organisationId: string,
  period?: { from: Date; to: Date },
  departments?: Departments,
): Promise<number | null> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);

  const roles = await prisma.pipelineRole.findMany({
    where: {
      organisationId,
      ...narrow(departments, 'pipelineRole'),
      status: 'FILLED',
      filledAt: period ? { gte: period.from, lte: period.to } : { gte: cutoff },
      openedAt: { not: null },
    },
    select: { openedAt: true, filledAt: true },
  });

  if (roles.length === 0) return null;

  const totalDays = roles.reduce((sum, r) => {
    const days = Math.floor(
      (r.filledAt!.getTime() - r.openedAt!.getTime()) / 86_400_000,
    );
    return sum + days;
  }, 0);

  return Math.round(totalDays / roles.length);
}

// ── f) getOfferAcceptanceRate ─────────────────────────────────────────────────
// Null when no offers were made in the period; a true 0% stays 0 (K7).

export async function getOfferAcceptanceRate(
  organisationId: string,
  fromDate: Date,
  toDate: Date,
  departments?: Departments,
): Promise<number | null> {
  const where = {
    organisationId,
    extendedAt: { gte: fromDate, lte: toDate },
    ...narrow(departments, 'offer'),
  };
  const [total, accepted] = await Promise.all([
    prisma.offer.count({ where }),
    prisma.offer.count({ where: { ...where, status: 'ACCEPTED' } }),
  ]);

  if (total === 0) return null;
  return round2((accepted / total) * 100);
}

// ── g) getPipelineFunnel ──────────────────────────────────────────────────────
// Uses groupBy aggregation — one query instead of loading all rows into memory.

export async function getPipelineFunnel(
  organisationId: string,
  departments?: Departments,
): Promise<FunnelPoint[]> {
  const rows = await prisma.application.groupBy({
    by: ['stage'],
    where: { pipelineRole: { organisationId }, ...narrow(departments, 'application') },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows.map((r) => ({ stage: r.stage, count: r._count.id }));
}

// ── h) getHeadcountByDepartment ───────────────────────────────────────────────

export async function getHeadcountByDepartment(
  organisationId: string,
  departments?: Departments,
): Promise<DeptPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['department'],
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      department: { not: null },
      startDate: { lte: new Date() },
      OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
    },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows
    .filter((r): r is typeof r & { department: string } => r.department !== null)
    .map((r) => ({ department: r.department, count: r._count.id }));
}

// ── i) getDepartmentAttrition ─────────────────────────────────────────────────

export async function getDepartmentAttrition(
  organisationId: string,
  fromDate: Date,
  toDate: Date,
): Promise<DeptAttritionPoint[]> {
  const departments = await getHeadcountByDepartment(organisationId);

  const results = await Promise.all(
    departments.map(async ({ department }) => {
      const rate = await getAttritionRate(organisationId, fromDate, toDate, department);
      return { department, rate };
    }),
  );

  return results.sort((a, b) => b.rate - a.rate);
}

// ── j) getHeadcountByLocation ─────────────────────────────────────────────────

export async function getHeadcountByLocation(
  organisationId: string,
  departments?: Departments,
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['location'],
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      location: { not: null },
      startDate: { lte: new Date() },
      OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
    },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows
    .filter((r): r is typeof r & { location: string } => r.location !== null)
    .map((r) => ({ label: r.location, count: r._count.id }));
}

// ── k) getHeadcountByEmploymentType ───────────────────────────────────────────

export async function getHeadcountByEmploymentType(
  organisationId: string,
  departments?: Departments,
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['employmentType'],
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      employmentType: { not: null },
      startDate: { lte: new Date() },
      OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
    },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows
    .filter((r): r is typeof r & { employmentType: string } => r.employmentType !== null)
    .map((r) => ({ label: r.employmentType, count: r._count.id }));
}

// ── l) getHeadcountByLevel ─────────────────────────────────────────────────────

export async function getHeadcountByLevel(
  organisationId: string,
  departments?: Departments,
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['level'],
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      level: { not: null },
      startDate: { lte: new Date() },
      OR: [{ endDate: null }, { endDate: { gt: new Date() } }],
    },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows
    .filter((r): r is typeof r & { level: string } => r.level !== null)
    .map((r) => ({ label: r.level, count: r._count.id }));
}

// ── Bonus: getMonthlyHiresAndAttrition ────────────────────────────────────────
// Single query: fetch all employees active in the window, group in-memory.
// Reduces from 2N queries to 1.

export async function getMonthlyHiresAndAttrition(
  organisationId: string,
  months: number,
  departments?: Departments,
  until: Date = new Date(),
): Promise<MonthlyHAPoint[]> {
  const now = until;
  const windowStart = startOfMonth(now.getFullYear(), now.getMonth() - (months - 1));
  const windowEnd = endOfMonth(now.getFullYear(), now.getMonth());

  const employees = await prisma.employee.findMany({
    where: {
      organisationId,
      ...narrow(departments, 'employee'),
      OR: [
        { startDate: { gte: windowStart, lte: windowEnd } },
        { endDate: { gte: windowStart, lte: windowEnd } },
      ],
    },
    select: { startDate: true, endDate: true },
  });

  const results: MonthlyHAPoint[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const from = startOfMonth(now.getFullYear(), now.getMonth() - i);
    const to = endOfMonth(now.getFullYear(), now.getMonth() - i);
    const label = monthLabel(from);

    let hires = 0;
    let departures = 0;
    for (const e of employees) {
      if (e.startDate && e.startDate >= from && e.startDate <= to) hires++;
      if (e.endDate && e.endDate >= from && e.endDate <= to) departures++;
    }
    results.push({ month: label, hires, departures });
  }

  return results;
}

// ── Headcount flow and retention cohorts (F11 step 2) ─────────────────────────

/** The people whose dates can move headcount in or before the window: one query, worked out in memory. */
async function tenures(organisationId: string, departments: Departments, until: Date) {
  return prisma.employee.findMany({
    where: { organisationId, ...narrow(departments, 'employee'), startDate: { not: null, lte: until } },
    select: { startDate: true, endDate: true },
  });
}

export async function getHeadcountFlow(
  organisationId: string,
  months: number,
  departments?: Departments,
  until: Date = new Date(),
): Promise<FlowMonth[]> {
  const people = await tenures(organisationId, departments, endOfMonth(until.getFullYear(), until.getMonth()));
  return headcountFlow(people, months, until);
}

export async function getRetentionCohorts(
  organisationId: string,
  departments?: Departments,
  today: Date = new Date(),
): Promise<Cohorts> {
  return chooseCohorts(await tenures(organisationId, departments, today), today);
}

// ── Metric registry / executeMetric ─────────────────────────────────────────

export * from './metrics';
export * from './flow';
export * from './spread';
export * from './filters';
export * from './reports';
export { inPipelineOrder, recordHiringState, REPORT_ROLE_LIMIT } from './hiringReport';
export type { HiringState, StageCount } from './hiringReport';
export * from './insights';
export * from './sources';
export * from './quality';
export * from './dimensions';
export * from './calculated';
export * from './links';
export { purposeHints } from './purposes';
export * from './purposeSetup';
export * from './relationships';
export * from './records';
export * from './watch';
export { COMPARED_MONTHS, type Direction, type FigureKind, type Verdict } from './unusual';
export { ExpressionError, FORMULA_FUNCTIONS, MAX_FORMULA_LENGTH } from './expressions';
