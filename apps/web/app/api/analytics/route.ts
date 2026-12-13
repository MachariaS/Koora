import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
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
  accessForRole,
  CUSTOM_CARD_PRESETS,
} from '@koora/analytics';

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseDate(value: string | null, fallbackDays: number): Date {
  if (value) {
    const d = new Date(value);
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date();
  d.setDate(d.getDate() - fallbackDays);
  return d;
}

// ── GET /api/analytics ────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked to this account.' }, { status: 400 });
  }
  const { organisationId } = user;
  // Restricted fields (F3.6) only for Owners and Admins.
  const access = accessForRole(user.role);

  const { searchParams } = request.nextUrl;
  const metric = searchParams.get('metric');
  const fromDate = parseDate(searchParams.get('from'), 90);
  const toDate = parseDate(searchParams.get('to'), 0);
  const department = searchParams.get('department') ?? undefined;
  const months = Math.max(1, Math.min(24, Number(searchParams.get('months') ?? 12)));

  // ── Single-metric mode ───────────────────────────────────────────────────────
  if (metric && metric !== 'all') {
    switch (metric) {
      case 'headcount':
        return NextResponse.json(await getHeadcount(organisationId, new Date(), department));
      case 'trend':
        return NextResponse.json(await getHeadcountTrend(organisationId, months));
      case 'attrition':
        return NextResponse.json(await getAttritionRate(organisationId, fromDate, toDate, department));
      case 'hires':
        return NextResponse.json(await getHiresByPeriod(organisationId, fromDate, toDate, department));
      case 'timeToFill':
        return NextResponse.json(await getTimeToFill(organisationId));
      case 'offerAcceptance':
        return NextResponse.json(await getOfferAcceptanceRate(organisationId, fromDate, toDate));
      case 'pipeline':
        return NextResponse.json(await getPipelineFunnel(organisationId));
      case 'deptBreakdown':
        return NextResponse.json(await getHeadcountByDepartment(organisationId));
      case 'locationBreakdown':
        return NextResponse.json(await getHeadcountByLocation(organisationId));
      case 'workforceMix': {
        const breakdownBy = searchParams.get('breakdownBy') ?? 'employmentType';
        return NextResponse.json(
          breakdownBy === 'level'
            ? await getHeadcountByLevel(organisationId)
            : await getHeadcountByEmploymentType(organisationId),
        );
      }
      case 'monthlyHA':
        return NextResponse.json(await getMonthlyHiresAndAttrition(organisationId, months));

      case 'customCard': {
        const metricConfigRaw = searchParams.get('metricConfig');
        if (metricConfigRaw) {
          let rawConfig: unknown;
          try {
            rawConfig = JSON.parse(metricConfigRaw);
          } catch {
            return NextResponse.json({ error: 'Invalid metricConfig JSON.' }, { status: 400 });
          }
          return NextResponse.json(await executeMetric(organisationId, rawConfig, undefined, access));
        }

        const metricKey = searchParams.get('metricKey') ?? 'active-headcount';
        const preset = CUSTOM_CARD_PRESETS[metricKey];
        if (!preset) {
          return NextResponse.json({ error: `Unknown metricKey: ${metricKey}` }, { status: 400 });
        }
        return NextResponse.json(await executeMetric(organisationId, preset.config, undefined, access));
      }

      case 'recentHires': {
        const limit = Math.max(1, Math.min(50, Number(searchParams.get('limit') ?? 10)));
        const hires = await prisma.employee.findMany({
          where: { organisationId, startDate: { not: null } },
          orderBy: { startDate: 'desc' },
          take: limit,
          select: { id: true, fullName: true, jobTitle: true, department: true, startDate: true },
        });
        return NextResponse.json(hires);
      }

      case 'openRoles': {
        const roles = await prisma.pipelineRole.findMany({
          where: { organisationId, status: 'OPEN' },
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
    getHeadcount(organisationId, new Date(), department),
    getHiresByPeriod(organisationId, fromDate, toDate, department),
    getAttritionRate(organisationId, fromDate, toDate, department),
    getOfferAcceptanceRate(organisationId, fromDate, toDate),
    getTimeToFill(organisationId),
    getHeadcountTrend(organisationId, months),
    getPipelineFunnel(organisationId),
    getHeadcountByDepartment(organisationId),
    getMonthlyHiresAndAttrition(organisationId, months),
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
