import { NextRequest, NextResponse } from 'next/server';
import { MetricSourceError, accessForRole, describeMetricSource, metricSourceRequestSchema } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';
import { fieldFiltersFromQuery, orderedDates, rangeBound } from '@/lib/widgets/query';

const KPI_METRICS: Record<string, string> = {
  'kpi-headcount': 'headcount',
  'kpi-hires': 'hires',
  'kpi-attrition': 'attrition',
  'kpi-time-to-fill': 'timeToFill',
  'kpi-offer-acceptance': 'offerAcceptance',
};

function requestFromParams(params: URLSearchParams): unknown {
  const widgetType = params.get('widgetType') ?? '';
  const opt = (key: string) => params.get(key) || undefined;
  const departments = params.getAll('department').filter(Boolean);
  const fieldFilters = fieldFiltersFromQuery(params.getAll('filter'));
  const dates = orderedDates(params.get('from'), params.get('to'));
  const filters = {
    from: rangeBound(dates.from, 'from') ?? undefined,
    to: rangeBound(dates.to, 'to') ?? undefined,
    ...(departments.length ? { departments } : {}),
    ...(fieldFilters.length ? { filters: fieldFilters } : {}),
  };
  if (widgetType === 'custom-card') {
    const raw = params.get('metricConfig');
    let config: unknown;
    if (raw) {
      try {
        config = JSON.parse(raw);
      } catch {
        return null;
      }
    }
    return { kind: 'custom', config, metricKey: opt('metricKey'), title: opt('title'), ...filters };
  }
  const metric = KPI_METRICS[widgetType];
  if (!metric) return null;
  return { kind: 'builtin', metric, ...filters };
}

/**
 * GET /api/analytics/source?widgetType=…&from=&to=&department=&metricConfig=|metricKey=
 * How a KPI or custom card's number is calculated and where its rows came from.
 */
export async function GET(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;

  const parsed = metricSourceRequestSchema.safeParse(requestFromParams(request.nextUrl.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: 'This widget has no source to show.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await describeMetricSource(user.organisationId, parsed.data, accessForRole(user.role)));
  } catch (err) {
    if (err instanceof MetricSourceError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
