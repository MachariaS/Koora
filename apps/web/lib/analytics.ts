// The answers behind /api/analytics, shared with shared views (F4.3), which
// call it with Member access so restricted fields never leave the organisation.

import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import {
  getHeadcount,
  getHeadcountTrend,
  getAttritionRate,
  getHiresByPeriod,
  getTimeToFill,
  getOfferAcceptanceRate,
  getPipelineFunnel,
  getHeadcountByDepartment,
  getHeadcountByLocation,
  getHeadcountByEmploymentType,
  getHeadcountByLevel,
  getMonthlyHiresAndAttrition,
  executeMetric,
  CUSTOM_CARD_PRESETS,
  type DashboardFilters,
  type MetricAccess,
} from '@koora/analytics';
import { rangeBound } from '@/lib/widgets/query';

// ── Helpers ───────────────────────────────────────────────────────────────────

function daysBack(fallbackDays: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - fallbackDays);
  return d;
}

/** The /api/analytics response for one organisation, read with `access`. */
export async function analyticsResponse(
  organisationId: string,
  access: MetricAccess,
  searchParams: URLSearchParams,
): Promise<NextResponse> {
  const metric = searchParams.get('metric');
  const from = rangeBound(searchParams.get('from'), 'from');
  const to = rangeBound(searchParams.get('to'), 'to');
  const fromDate = from ?? daysBack(90);
  const toDate = to ?? new Date();
  const period = { from: fromDate, to: toDate };
  // Repeated for several departments; they combine as "any of these".
  const departments = searchParams.getAll('department').filter(Boolean);
  const inDepartments = departments.length ? { department: { in: departments } } : {};
  const months = Math.max(1, Math.min(24, Number(searchParams.get('months')) || 12));

  // ── Single-metric mode ───────────────────────────────────────────────────────
  if (metric && metric !== 'all') {
    switch (metric) {
      case 'headcount':
        return NextResponse.json(await getHeadcount(organisationId, new Date(), departments));
      case 'trend':
        return NextResponse.json(await getHeadcountTrend(organisationId, months, departments, toDate));
      case 'attrition':
        return NextResponse.json(await getAttritionRate(organisationId, fromDate, toDate, departments));
      case 'hires':
        return NextResponse.json(await getHiresByPeriod(organisationId, fromDate, toDate, departments));
      case 'timeToFill':
        return NextResponse.json(await getTimeToFill(organisationId, period, departments));
      case 'offerAcceptance':
        return NextResponse.json(await getOfferAcceptanceRate(organisationId, fromDate, toDate, departments));
      case 'pipeline':
        return NextResponse.json(await getPipelineFunnel(organisationId, departments));
      case 'deptBreakdown':
        return NextResponse.json(await getHeadcountByDepartment(organisationId, departments));
      case 'locationBreakdown':
        return NextResponse.json(await getHeadcountByLocation(organisationId, departments));
      case 'workforceMix': {
        const breakdownBy = searchParams.get('breakdownBy') ?? 'employmentType';
        return NextResponse.json(
          breakdownBy === 'level'
            ? await getHeadcountByLevel(organisationId, departments)
            : await getHeadcountByEmploymentType(organisationId, departments),
        );
      }
      case 'monthlyHA':
        return NextResponse.json(await getMonthlyHiresAndAttrition(organisationId, months, departments, toDate));

      case 'customCard': {
        // Without both dates the card keeps its own period.
        const dashboard: DashboardFilters = { ...(from && to ? { from, to } : {}), departments };
        const metricConfigRaw = searchParams.get('metricConfig');
        if (metricConfigRaw) {
          let rawConfig: unknown;
          try {
            rawConfig = JSON.parse(metricConfigRaw);
          } catch {
            return NextResponse.json({ error: 'Invalid metricConfig JSON.' }, { status: 400 });
          }
          return NextResponse.json(await executeMetric(organisationId, rawConfig, undefined, access, dashboard));
        }

        const metricKey = searchParams.get('metricKey') ?? 'active-headcount';
        const preset = CUSTOM_CARD_PRESETS[metricKey];
        if (!preset) {
          return NextResponse.json({ error: `Unknown metricKey: ${metricKey}` }, { status: 400 });
        }
        return NextResponse.json(await executeMetric(organisationId, preset.config, undefined, access, dashboard));
      }

      case 'recentHires': {
        const limit = Math.max(1, Math.min(50, Number(searchParams.get('limit') ?? 10)));
        const hires = await prisma.employee.findMany({
          where: { organisationId, startDate: { gte: fromDate, lte: toDate }, ...inDepartments },
          orderBy: { startDate: 'desc' },
          take: limit,
          select: { id: true, fullName: true, jobTitle: true, department: true, startDate: true },
        });
        return NextResponse.json(hires);
      }

      case 'openRoles': {
        const roles = await prisma.pipelineRole.findMany({
          where: { organisationId, status: 'OPEN', ...inDepartments },
          orderBy: { openedAt: 'desc' },
          select: {
            id: true,
            title: true,
            department: true,
            openedAt: true,
            _count: { select: { applications: true } },
          },
        });
        return NextResponse.json(
          roles.map((r) => ({
            id: r.id,
            title: r.title,
            department: r.department,
            openedAt: r.openedAt,
            applicationCount: r._count.applications,
          })),
        );
      }

      default:
        return NextResponse.json({ error: `Unknown metric: ${metric}` }, { status: 400 });
    }
  }

  // ── Batch mode (metric=all or omitted) ───────────────────────────────────────
  const [
    headcount,
    hiresByPeriod,
    attritionRate,
    offerAcceptance,
    timeToFill,
    trend,
    pipeline,
    deptBreakdown,
    monthlyHiresAttrition,
  ] = await Promise.all([
    getHeadcount(organisationId, new Date(), departments),
    getHiresByPeriod(organisationId, fromDate, toDate, departments),
    getAttritionRate(organisationId, fromDate, toDate, departments),
    getOfferAcceptanceRate(organisationId, fromDate, toDate, departments),
    getTimeToFill(organisationId, period, departments),
    getHeadcountTrend(organisationId, months, departments, toDate),
    getPipelineFunnel(organisationId, departments),
    getHeadcountByDepartment(organisationId, departments),
    getMonthlyHiresAndAttrition(organisationId, months, departments, toDate),
  ]);

  return NextResponse.json({
    headcount,
    hiresByPeriod,
    attritionRate,
    offerAcceptance,
    timeToFill,
    trend,
    pipeline,
    deptBreakdown,
    monthlyHiresAttrition,
  });
}
