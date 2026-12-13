import { prisma } from '@koora/db';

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

// ── a) getHeadcount ───────────────────────────────────────────────────────────
// Count employees who were active on `asOf` date: started before asOf and
// either have no end date or ended after asOf.

export async function getHeadcount(
  organisationId: string,
  asOf: Date = new Date(),
  department?: string,
): Promise<number> {
  return prisma.employee.count({
    where: {
      organisationId,
      ...(department ? { department } : {}),
      startDate: { lte: asOf },
      OR: [{ endDate: null }, { endDate: { gt: asOf } }],
    },
  });
}

// ── b) getHeadcountTrend ──────────────────────────────────────────────────────
// Single query: fetch all employees whose tenure overlaps the window, then
// calculate headcount at each month-end in-memory — O(1) queries regardless
// of how many months are requested.

export async function getHeadcountTrend(
  organisationId: string,
  months: number,
): Promise<TrendPoint[]> {
  const now = new Date();

  const employees = await prisma.employee.findMany({
    where: {
      organisationId,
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
  department?: string,
): Promise<number> {
  const deptFilter = department ? { department } : {};

  const departures = await prisma.employee.count({
    where: {
      organisationId,
      ...deptFilter,
      endDate: { gte: fromDate, lte: toDate },
    },
  });

  const [startCount, endCount] = await Promise.all([
    getHeadcount(organisationId, fromDate, department),
    getHeadcount(organisationId, toDate, department),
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
  department?: string,
): Promise<number> {
  return prisma.employee.count({
    where: {
      organisationId,
      ...(department ? { department } : {}),
      startDate: { gte: fromDate, lte: toDate },
    },
  });
}

// ── e) getTimeToFill ──────────────────────────────────────────────────────────

export async function getTimeToFill(organisationId: string): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);

  const roles = await prisma.pipelineRole.findMany({
    where: {
      organisationId,
      status: 'FILLED',
      filledAt: { gte: cutoff },
      openedAt: { not: null },
    },
    select: { openedAt: true, filledAt: true },
  });

  if (roles.length === 0) return 0;

  const totalDays = roles.reduce((sum, r) => {
    const days = Math.floor(
      (r.filledAt!.getTime() - r.openedAt!.getTime()) / 86_400_000,
    );
    return sum + days;
  }, 0);

  return Math.round(totalDays / roles.length);
}

// ── f) getOfferAcceptanceRate ─────────────────────────────────────────────────

export async function getOfferAcceptanceRate(
  organisationId: string,
  fromDate: Date,
  toDate: Date,
): Promise<number> {
  const [total, accepted] = await Promise.all([
    prisma.offer.count({
      where: {
        organisationId,
        extendedAt: { gte: fromDate, lte: toDate },
      },
    }),
    prisma.offer.count({
      where: {
        organisationId,
        status: 'ACCEPTED',
        extendedAt: { gte: fromDate, lte: toDate },
      },
    }),
  ]);

  if (total === 0) return 0;
  return round2((accepted / total) * 100);
}

// ── g) getPipelineFunnel ──────────────────────────────────────────────────────
// Uses groupBy aggregation — one query instead of loading all rows into memory.

export async function getPipelineFunnel(
  organisationId: string,
): Promise<FunnelPoint[]> {
  const rows = await prisma.application.groupBy({
    by: ['stage'],
    where: { pipelineRole: { organisationId } },
    _count: { id: true },
    orderBy: { _count: { id: 'desc' } },
  });

  return rows.map((r) => ({ stage: r.stage, count: r._count.id }));
}

// ── h) getHeadcountByDepartment ───────────────────────────────────────────────

export async function getHeadcountByDepartment(
  organisationId: string,
): Promise<DeptPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['department'],
    where: {
      organisationId,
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
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['location'],
    where: {
      organisationId,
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
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['employmentType'],
    where: {
      organisationId,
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
): Promise<BreakdownPoint[]> {
  const rows = await prisma.employee.groupBy({
    by: ['level'],
    where: {
      organisationId,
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
): Promise<MonthlyHAPoint[]> {
  const now = new Date();
  const windowStart = startOfMonth(now.getFullYear(), now.getMonth() - (months - 1));
  const windowEnd = endOfMonth(now.getFullYear(), now.getMonth());

  const employees = await prisma.employee.findMany({
    where: {
      organisationId,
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

// ── Metric registry / executeMetric ─────────────────────────────────────────

export * from './metrics';
export * from './insights';
export * from './sources';
export * from './quality';
export * from './dimensions';
