// Pure helpers that turn a widget and the dashboard filters into the query
// /api/analytics answers. Shared by the dashboard (in the browser) and shared
// views (F4.3), where the server builds the query from the stored layout so a
// link holder cannot ask for anything the dashboard does not show.

import { z } from 'zod';
import type { FieldFilter, FilterNote } from '@koora/analytics';
import { isSpread } from '@koora/agent/visual';
import type { WidgetConfig } from './registry';

export type Preset = '30d' | '90d' | '6m' | '12m' | 'ytd' | 'custom';

export interface FilterValues {
  preset: Preset;
  from: string; // YYYY-MM-DD
  to: string;
  departments: string[];
  months: number;
  /** Filters on any other field, e.g. location. Each keeps records with any of its values. */
  filters?: FieldFilter[];
}

// The same limits as fieldFiltersSchema in @koora/analytics, which the browser cannot import.
export const fieldFiltersQuerySchema = z
  .array(z.object({ field: z.string().min(1).max(200), values: z.array(z.string().min(1).max(200)).min(1).max(50) }).strict())
  .max(10);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD.');

export const filterValuesSchema = z
  .object({
    preset: z.enum(['30d', '90d', '6m', '12m', 'ytd', 'custom']),
    from: isoDate,
    to: isoDate,
    departments: z.array(z.string().trim().min(1).max(200)).max(50),
    months: z.number().int().min(1).max(24),
    filters: fieldFiltersQuerySchema.optional(),
  })
  .strict();

function toIso(d: Date): string {
  return d.toISOString().split('T')[0];
}

/** A link's dates in order: a reversed range is swapped rather than read as empty (K9). */
export function orderedDates(from: string | null | undefined, to: string | null | undefined): { from: string | null; to: string | null } {
  if (from && to && /^\d{4}-\d{2}-\d{2}/.test(from) && /^\d{4}-\d{2}-\d{2}/.test(to) && from.slice(0, 10) > to.slice(0, 10)) return { from: to, to: from };
  return { from: from ?? null, to: to ?? null };
}

/**
 * One end of a date range from a query. A plain date covers the whole day, so
 * a range ending on the 30th includes everything on the 30th.
 */
export function rangeBound(value: string | null, end: 'from' | 'to'): Date | null {
  if (!value) return null;
  const d = new Date(end === 'to' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Calendar months a range touches, for the month-by-month charts (at most 24). */
export function monthsInRange(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return Math.max(1, Math.min(24, (ty - fy) * 12 + (tm - fm) + 1));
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
  // A custom card can opt out of every dashboard filter and keep its own.
  const optedOut = ignoresFilters(widgetType, config);
  // Decide date range: widget-level override or dashboard filters
  const useFilters = !config.dateRange || config.dateRange === 'dashboard';

  const params: Record<string, string> = useFilters && !optedOut
    ? {
        from: filters.from,
        to: filters.to,
        months: String(filters.preset === 'custom' ? monthsInRange(filters.from, filters.to) : filters.months),
      }
    : {};

  if (!optedOut && !useFilters && config.dateRange) {
    const to = toIso(now);
    const d = new Date(now);
    switch (config.dateRange) {
      case '30d': d.setDate(d.getDate() - 30); break;
      case '90d': d.setDate(d.getDate() - 90); break;
      case '12m':
      default: d.setMonth(d.getMonth() - 12); break;
    }
    params.from = toIso(d); params.to = to; params.months = config.dateRange === '12m' ? '12' : config.dateRange === '30d' ? '1' : '3';
  }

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
    case 'chart-headcount-bridge':
    case 'chart-hires-attrition-rate': params.metric = 'flow'; break;
    case 'chart-retention-cohorts': params.metric = 'cohorts'; break;
    case 'table-recent-hires':    params.metric = 'recentHires'; params.limit = String(config.limit ?? 10); break;
    case 'table-open-roles':      params.metric = 'openRoles'; break;
    case 'custom-card':
      params.metric = 'customCard';
      if (config.metricConfig) {
        params.metricConfig = JSON.stringify(config.metricConfig);
        // These charts need each record's number, which only the server sees: it answers with the spread.
        if (isSpread(config.visual?.chart)) params.spread = config.visual.chart;
      } else {
        params.metricKey = config.metricKey ?? 'active-headcount';
      }
      break;
    default: return null;
  }

  const query = new URLSearchParams(params);
  // A widget's own date range replaces the dashboard's dates only: the other filters still apply.
  if (!optedOut) for (const d of filters.departments) query.append('department', d);
  if (!optedOut) appendFieldFilters(query, filters.filters);
  return query;
}

/** A custom card set to keep its own period and filters. */
export function ignoresFilters(widgetType: string, config: WidgetConfig): boolean {
  return widgetType === 'custom-card' && config.ignoreFilters === true;
}

const TODAY: FilterNote = { badge: 'As of today', detail: 'Shows the position today. The other filters apply; the dashboard dates do not.' };

/** Built-in widgets that show the position today or every application, whatever the dates. */
const UNDATED_WIDGETS: Record<string, FilterNote> = {
  'kpi-headcount': TODAY,
  'chart-department-breakdown': TODAY,
  'chart-location-breakdown': TODAY,
  'chart-workforce-mix': TODAY,
  'table-open-roles': TODAY,
  'chart-retention-cohorts': {
    badge: 'Up to today',
    detail: 'Follows the hires of each of the last 8 quarters, or 5 years when quarters are too small to show, up to today. The other filters apply; the dashboard dates do not.',
  },
  'chart-pipeline-funnel': {
    badge: 'All dates',
    detail: 'Shows every application. The other filters apply; the dashboard dates do not.',
  },
};

const OWN_DATES: Record<string, string> = { '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months' };

/** Badges for what a widget does differently from the dashboard filters. Custom cards add those the server returns. */
export function filterNotes(widgetType: string, config: WidgetConfig): FilterNote[] {
  if (ignoresFilters(widgetType, config)) {
    return [{ badge: 'Ignores dashboard filters', detail: 'This card keeps its own period and filters, whatever the dashboard shows.' }];
  }
  if (UNDATED_WIDGETS[widgetType]) return [UNDATED_WIDGETS[widgetType]];
  const own = config.dateRange ? OWN_DATES[config.dateRange] : undefined;
  return own ? [{ badge: own, detail: "This card has its own date range, so the dashboard dates do not apply. The other filters do." }] : [];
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
export function describeFilters(filters: FilterValues, labels: Record<string, string> = {}): string {
  const range = `${formatDay(filters.from)} to ${formatDay(filters.to)}`;
  const period = filters.preset === 'custom' ? range : `${PRESET_LABELS[filters.preset]} (${range})`;
  const parts = [period];
  if (filters.departments.length) parts.push(filters.departments.join(', '));
  // A filter without a label is one this reader may not see, or whose field is gone: neither is applied.
  for (const f of filters.filters ?? []) {
    if (labels[f.field]) parts.push(`${labels[f.field]}: ${f.values.map(filterValueLabel).join(', ')}`);
  }
  return parts.join(' · ');
}

/** Koora's own one-word codes. Other words in capitals stay: "HR" and "NHS" are names. */
const ONE_WORD_CODES = new Set(['CONTRACTOR', 'INTERN', 'ACTIVE', 'INACTIVE', 'OPEN', 'FILLED', 'CLOSED', 'HIRED', 'REJECTED', 'WITHDRAWN', 'PENDING', 'ACCEPTED', 'DECLINED', 'RESCINDED']);

/** "FULL_TIME" as "Full time"; anything else as it is stored. */
export function filterValueLabel(value: string): string {
  if (!ONE_WORD_CODES.has(value) && !/^[A-Z]+(_[A-Z]+)+$/.test(value)) return value;
  const words = value.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ── Filters on any field ─────────────────────────────────────────────────────

/** Adds `filter=<field>:<value>` once per value. */
export function appendFieldFilters(query: URLSearchParams, filters: FieldFilter[] | undefined): void {
  for (const f of filters ?? []) for (const v of f.values) query.append('filter', `${f.field}:${v}`);
}

/** The filters in repeated `filter=<field>:<value>` values. Malformed ones are dropped. */
export function fieldFiltersFromQuery(value: string | string[] | undefined): FieldFilter[] {
  const byField = new Map<string, Set<string>>();
  for (const raw of Array.isArray(value) ? value : value ? [value] : []) {
    const at = raw.indexOf(':');
    const field = raw.slice(0, at).trim();
    const v = raw.slice(at + 1);
    if (at < 1 || !v || field.length > 200 || v.length > 200) continue;
    if (!byField.has(field) && byField.size >= 10) continue;
    const values = byField.get(field) ?? new Set<string>();
    if (values.size < 50) values.add(v);
    byField.set(field, values);
  }
  return [...byField].map(([field, values]) => ({ field, values: [...values] }));
}

/** The department filter's key; every other key is a field's. */
export const DEPARTMENT_KEY = 'department';

/** The values a filter keeps; empty when it is not set. */
export function filterSelection(filters: FilterValues, key: string): string[] {
  if (key === DEPARTMENT_KEY) return filters.departments;
  return filters.filters?.find((f) => f.field === key)?.values ?? [];
}

/** The filters with one key's values replaced. No values clears it. */
export function withFilter(filters: FilterValues, key: string, values: string[]): FilterValues {
  if (key === DEPARTMENT_KEY) return { ...filters, departments: values };
  const current = filters.filters ?? [];
  const next = !values.length
    ? current.filter((f) => f.field !== key)
    : current.some((f) => f.field === key)
      ? current.map((f) => (f.field === key ? { field: key, values } : f))
      : [...current, { field: key, values }];
  const result = { ...filters, filters: next };
  if (!next.length) delete (result as FilterValues).filters;
  return result;
}

/**
 * A click on one part of a chart: filter to just that value, or clear the
 * filter when it already is just that. With `add` (Ctrl or Cmd held) the value
 * joins or leaves the ones already chosen.
 */
export function toggleFilter(filters: FilterValues, key: string, value: string, add = false): FilterValues {
  const selected = filterSelection(filters, key);
  const has = selected.includes(value);
  if (add) return withFilter(filters, key, has ? selected.filter((v) => v !== value) : [...selected, value]);
  return withFilter(filters, key, has && selected.length === 1 ? [] : [value]);
}

/** `?department=A&department=B`, or one department from an older link. */
export function departmentsFromQuery(value: string | string[] | undefined): string[] {
  return [...new Set((Array.isArray(value) ? value : [value ?? '']).map((d) => d.trim()).filter(Boolean))];
}

/** Filters from a URL's query (the PDF export link), or the 90-day default. */
export function filtersFromQuery(query: Record<string, string | string[] | undefined>, now: Date = new Date()): FilterValues {
  const one = (k: string) => (typeof query[k] === 'string' ? (query[k] as string) : undefined);
  const fieldFilters = fieldFiltersFromQuery(query.filter);
  const dates = orderedDates(one('from'), one('to'));
  const parsed = filterValuesSchema.safeParse({
    // An older link has dates but no preset: keep its dates.
    preset: one('preset') ?? (dates.from && dates.to ? 'custom' : '90d'),
    from: dates.from ?? '',
    to: dates.to ?? '',
    departments: departmentsFromQuery(query.department),
    months: Number(one('months') ?? 3),
    ...(fieldFilters.length ? { filters: fieldFilters } : {}),
  });
  if (parsed.success) return currentFilters(parsed.data, now);
  return { preset: '90d', departments: departmentsFromQuery(query.department).slice(0, 50), ...presetToRange('90d', now), ...(fieldFilters.length ? { filters: fieldFilters } : {}) };
}

/** The query that carries filters in a dashboard link or to the PDF export page. */
export function filtersToQuery(filters: FilterValues): URLSearchParams {
  const q = new URLSearchParams({ preset: filters.preset, from: filters.from, to: filters.to, months: String(filters.months) });
  for (const d of filters.departments) q.append('department', d);
  appendFieldFilters(q, filters.filters);
  return q;
}
