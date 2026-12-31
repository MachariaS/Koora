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
  getHeadcountFlow,
  getRetentionCohorts,
  executeMetric,
  CUSTOM_CARD_PRESETS,
  SPREAD_KINDS,
  builtinFilterScope,
  type DashboardFilters,
  type FilterNote,
  type MetricAccess,
} from '@koora/analytics';
import { fieldFiltersFromQuery, orderedDates, rangeBound } from '@/lib/widgets/query';

// ── Helpers ───────────────────────────────────────────────────────────────────

function daysBack(fallbackDays: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - fallbackDays);
  return d;
}

/** Where a built-in widget's notes about filters it could not apply travel: its body is the bare data. */
export const FILTER_NOTES_HEADER = 'x-koora-filter-notes';

type Model = Parameters<typeof builtinFilterScope>[1];

const METRIC_MODELS: Record<string, Model> = {
  headcount: 'employee',
  trend: 'employee',
  attrition: 'employee',
  hires: 'employee',
  deptBreakdown: 'employee',
  locationBreakdown: 'employee',
  workforceMix: 'employee',
  monthlyHA: 'employee',
  flow: 'employee',
  cohorts: 'employee',
  recentHires: 'employee',
  timeToFill: 'pipelineRole',
  openRoles: 'pipelineRole',
  offerAcceptance: 'offer',
  pipeline: 'application',
};

/** The /api/analytics response for one organisation, read with `access`. */
export async function analyticsResponse(
  organisationId: string,
  access: MetricAccess,
  searchParams: URLSearchParams,
): Promise<NextResponse> {
  const metric = searchParams.get('metric');
  const dates = orderedDates(searchParams.get('from'), searchParams.get('to'));
  const from = rangeBound(dates.from, 'from');
  const to = rangeBound(dates.to, 'to');
  const fromDate = from ?? daysBack(90);
  const toDate = to ?? new Date();
  const period = { from: fromDate, to: toDate };
  // Repeated for several departments; they combine as "any of these".
  const departments = searchParams.getAll('department').filter(Boolean);
  const filters = fieldFiltersFromQuery(searchParams.getAll('filter'));
  const months = Math.max(1, Math.min(24, Number(searchParams.get('months')) || 12));

  // ── Single-metric mode ───────────────────────────────────────────────────────
  if (metric && metric !== 'all') {
    const model = METRIC_MODELS[metric];
    const { scope, notes } = model
      ? await builtinFilterScope(organisationId, model, { departments, filters }, access)
      : { scope: undefined, notes: [] as FilterNote[] };
    const answer = (data: unknown) =>
      NextResponse.json(data, notes.length ? { headers: { [FILTER_NOTES_HEADER]: encodeURIComponent(JSON.stringify(notes)) } } : undefined);
    const narrowed = scope && model ? { AND: scope.clauses(model) } : {};

    switch (metric) {
      case 'headcount':
        return answer(await getHeadcount(organisationId, new Date(), scope));
      case 'trend':
        return answer(await getHeadcountTrend(organisationId, months, scope, toDate));
      case 'attrition':
        return answer(await getAttritionRate(organisationId, fromDate, toDate, scope));
      case 'hires':
        return answer(await getHiresByPeriod(organisationId, fromDate, toDate, scope));
      case 'timeToFill':
        return answer(await getTimeToFill(organisationId, period, scope));
      case 'offerAcceptance':
        return answer(await getOfferAcceptanceRate(organisationId, fromDate, toDate, scope));
      case 'pipeline':
        return answer(await getPipelineFunnel(organisationId, scope));
      case 'deptBreakdown':
        return answer(await getHeadcountByDepartment(organisationId, scope));
      case 'locationBreakdown':
        return answer(await getHeadcountByLocation(organisationId, scope));
      case 'workforceMix': {
        const breakdownBy = searchParams.get('breakdownBy') ?? 'employmentType';
        return answer(
          breakdownBy === 'level'
            ? await getHeadcountByLevel(organisationId, scope)
            : await getHeadcountByEmploymentType(organisationId, scope),
        );
      }
      case 'monthlyHA':
        return answer(await getMonthlyHiresAndAttrition(organisationId, months, scope, toDate));
      case 'flow':
        return answer(await getHeadcountFlow(organisationId, months, scope, toDate));
      case 'cohorts':
        return answer(await getRetentionCohorts(organisationId, scope));

      case 'customCard': {
        // Without both dates the card keeps its own period.
        const dashboard: DashboardFilters = { ...(from && to ? { from, to } : {}), departments, filters };
        const metricConfigRaw = searchParams.get('metricConfig');
        if (metricConfigRaw) {
          let rawConfig: unknown;
          try {
            rawConfig = JSON.parse(metricConfigRaw);
          } catch {
            return NextResponse.json({ error: 'Invalid metricConfig JSON.' }, { status: 400 });
          }
          const spread = SPREAD_KINDS.find((kind) => kind === searchParams.get('spread'));
          return NextResponse.json(await executeMetric(organisationId, rawConfig, undefined, access, dashboard, spread));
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
          where: { organisationId, startDate: { gte: fromDate, lte: toDate }, ...narrowed },
          orderBy: { startDate: 'desc' },
          take: limit,
          select: { id: true, fullName: true, jobTitle: true, department: true, startDate: true },
        });
        return answer(hires);
      }

      case 'openRoles': {
        const roles = await prisma.pipelineRole.findMany({
          where: { organisationId, status: 'OPEN', ...narrowed },
          orderBy: { openedAt: 'desc' },
          select: {
            id: true,
            title: true,
            department: true,
            openedAt: true,
            openings: true,
            _count: { select: { applications: true } },
          },
        });
        return answer(
          roles.map((r) => ({
            id: r.id,
            title: r.title,
            department: r.department,
            openedAt: r.openedAt,
            openings: r.openings,
            applicationCount: r._count.applications,
          })),
        );
      }

      default:
        return NextResponse.json({ error: `Unknown metric: ${metric}` }, { status: 400 });
    }
  }

  // ── Batch mode (metric=all or omitted) ───────────────────────────────────────
  const scopeFor = async (model: Model) => (await builtinFilterScope(organisationId, model, { departments, filters }, access)).scope;
  const [people, roles, offers, applications] = await Promise.all([
    scopeFor('employee'),
    scopeFor('pipelineRole'),
    scopeFor('offer'),
    scopeFor('application'),
  ]);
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
    getHeadcount(organisationId, new Date(), people),
    getHiresByPeriod(organisationId, fromDate, toDate, people),
    getAttritionRate(organisationId, fromDate, toDate, people),
    getOfferAcceptanceRate(organisationId, fromDate, toDate, offers),
    getTimeToFill(organisationId, period, roles),
    getHeadcountTrend(organisationId, months, people, toDate),
    getPipelineFunnel(organisationId, applications),
    getHeadcountByDepartment(organisationId, people),
    getMonthlyHiresAndAttrition(organisationId, months, people, toDate),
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
