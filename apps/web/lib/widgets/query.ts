// Pure helpers that turn a widget and the dashboard filters into the query
// /api/analytics answers. Shared by the dashboard (in the browser) and shared
// views (F4.3), where the server builds the query from the stored layout so a
// link holder cannot ask for anything the dashboard does not show.

import { z } from 'zod';
import type { WidgetConfig } from './registry';

export type Preset = '30d' | '90d' | '6m' | '12m' | 'ytd' | 'custom';

export interface FilterValues {
  preset: Preset;
  from: string; // YYYY-MM-DD
  to: string;
  departments: string[];
  months: number;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD.');

export const filterValuesSchema = z
  .object({
    preset: z.enum(['30d', '90d', '6m', '12m', 'ytd', 'custom']),
    from: isoDate,
    to: isoDate,
    departments: z.array(z.string().trim().min(1).max(200)).max(50),
    months: z.number().int().min(1).max(24),
  })
  .strict();

function toIso(d: Date): string {
  return d.toISOString().split('T')[0];
}

/** The dates a preset covers on `now`. */
export function presetToRange(preset: Preset, now: Date = new Date()): { from: string; to: string; months: number } {
  const to = toIso(now);
  const d = new Date(now);
  switch (preset) {
    case '30d':
      d.setDate(d.getDate() - 30);
      return { from: toIso(d), to, months: 1 };
    case '6m':
      d.setMonth(d.getMonth() - 6);
      return { from: toIso(d), to, months: 6 };
    case '12m':
      d.setMonth(d.getMonth() - 12);
      return { from: toIso(d), to, months: 12 };
    case 'ytd':
      return { from: `${now.getFullYear()}-01-01`, to, months: now.getMonth() + 1 };
    case '90d':
    default:
      d.setDate(d.getDate() - 90);
      return { from: toIso(d), to, months: 3 };
  }
}

/** Stored filters as of `now`: a rolling preset moves with the calendar, a custom range stays put. */
export function currentFilters(filters: FilterValues, now: Date = new Date()): FilterValues {
  if (filters.preset === 'custom') return filters;
  return { ...filters, ...presetToRange(filters.preset, now) };
}

/** The /api/analytics query for a widget, or null for a widget type with no data. */
export function analyticsParams(
  widgetType: string,
  config: WidgetConfig,
  filters: FilterValues,
  now: Date = new Date(),
): URLSearchParams | null {
  // Decide date range: widget-level override or dashboard filters
  const useFilters = !config.dateRange || config.dateRange === 'dashboard';

  const params: Record<string, string> = useFilters
    ? { from: filters.from, to: filters.to, months: String(filters.months) }
    : {};

  if (!useFilters && config.dateRange) {
    const to = toIso(now);
    const d = new Date(now);
    switch (config.dateRange) {
      case '30d': d.setDate(d.getDate() - 30); break;
      case '90d': d.setDate(d.getDate() - 90); break;
      case '12m':
      default: d.setMonth(d.getMonth() - 12); break;
    }
    params.from = toIso(d); params.to = to; params.months = config.dateRange === '12m' ? '12' : '3';
  }

  if (filters.departments[0] && useFilters) params.department = filters.departments[0];

  switch (widgetType) {
    case 'kpi-headcount':         params.metric = 'headcount'; break;
    case 'kpi-hires':             params.metric = 'hires'; break;
    case 'kpi-attrition':         params.metric = 'attrition'; break;
    case 'kpi-time-to-fill':      params.metric = 'timeToFill'; break;
    case 'kpi-offer-acceptance':  params.metric = 'offerAcceptance'; break;
    case 'chart-headcount-trend': params.metric = 'trend'; break;
    case 'chart-department-breakdown': params.metric = 'deptBreakdown'; break;
    case 'chart-location-breakdown': params.metric = 'locationBreakdown'; break;
    case 'chart-workforce-mix':
      params.metric = 'workforceMix';
      params.breakdownBy = config.breakdownBy ?? 'employmentType';
      break;
    case 'chart-pipeline-funnel': params.metric = 'pipeline'; break;
    case 'chart-hires-vs-attrition': params.metric = 'monthlyHA'; break;
    case 'table-recent-hires':    params.metric = 'recentHires'; params.limit = String(config.limit ?? 10); break;
    case 'table-open-roles':      params.metric = 'openRoles'; break;
    case 'custom-card':
      params.metric = 'customCard';
      if (config.metricConfig) {
        params.metricConfig = JSON.stringify(config.metricConfig);
      } else {
        params.metricKey = config.metricKey ?? 'active-headcount';
      }
      break;
    default: return null;
  }

  return new URLSearchParams(params);
}

/**
 * Widgets a shared view leaves out, with the reason shown in their place.
 * The recent hires table lists people by name, and a share link leaves the
 * organisation.
 */
export const SHARE_HIDDEN_WIDGETS: Record<string, string> = {
  'table-recent-hires': 'This table lists people by name, so it is not included in shared views.',
};

const PRESET_LABELS: Record<Preset, string> = {
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  '6m': 'Last 6 months',
  '12m': 'Last 12 months',
  ytd: 'This year',
  custom: 'Custom range',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "14 Sep 2026", the same in every runtime (ICU data differs between Node and browsers). */
function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Last 90 days (14 Sep 2026 to 13 Dec 2026) · Engineering": the period a static copy shows. */
export function describeFilters(filters: FilterValues): string {
  const range = `${formatDay(filters.from)} to ${formatDay(filters.to)}`;
  const period = filters.preset === 'custom' ? range : `${PRESET_LABELS[filters.preset]} (${range})`;
  return filters.departments[0] ? `${period} · ${filters.departments[0]}` : period;
}

/** Filters from a URL's query (the PDF export link), or the 90-day default. */
export function filtersFromQuery(query: Record<string, string | string[] | undefined>, now: Date = new Date()): FilterValues {
  const one = (k: string) => (typeof query[k] === 'string' ? (query[k] as string) : undefined);
  const parsed = filterValuesSchema.safeParse({
    preset: one('preset') ?? '90d',
    from: one('from') ?? '',
    to: one('to') ?? '',
    departments: one('department') ? [one('department')] : [],
    months: Number(one('months') ?? 3),
  });
  if (parsed.success) return currentFilters(parsed.data, now);
  return { preset: '90d', departments: [], ...presetToRange('90d', now) };
}

/** The query that carries filters to the PDF export page. */
export function filtersToQuery(filters: FilterValues): URLSearchParams {
  const q = new URLSearchParams({ preset: filters.preset, from: filters.from, to: filters.to, months: String(filters.months) });
  if (filters.departments[0]) q.set('department', filters.departments[0]);
  return q;
}
