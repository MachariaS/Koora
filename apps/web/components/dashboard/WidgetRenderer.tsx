'use client';

import { useEffect, useState } from 'react';
import type React from 'react';
import { KpiCard } from '@/components/analytics/KpiCard';
import { HeadcountTrendChart } from '@/components/analytics/HeadcountTrendChart';
import { DepartmentBreakdownChart } from '@/components/analytics/DepartmentBreakdownChart';
import { LocationBreakdownChart } from '@/components/analytics/LocationBreakdownChart';
import { WorkforceMixChart } from '@/components/analytics/WorkforceMixChart';
import { PipelineFunnelChart } from '@/components/analytics/PipelineFunnelChart';
import { HiresVsAttritionChart } from '@/components/analytics/HiresVsAttritionChart';
import { CustomCardWidget } from '@/components/dashboard/CustomCardWidget';
import { MetricSourceDrawer } from '@/components/dashboard/MetricSourceDrawer';
import type { TrendPoint } from '@/components/analytics/HeadcountTrendChart';
import type { DeptPoint } from '@/components/analytics/DepartmentBreakdownChart';
import type { BreakdownPoint } from '@/components/analytics/LocationBreakdownChart';
import type { FunnelPoint } from '@/components/analytics/PipelineFunnelChart';
import type { MonthlyHAPoint } from '@/components/analytics/HiresVsAttritionChart';
import type { MetricResult } from '@koora/analytics';
import { WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';

// ── Data types ────────────────────────────────────────────────────────────────

interface RecentHire {
  id: string;
  fullName: string;
  jobTitle: string | null;
  department: string | null;
  startDate: string | null;
}

interface OpenRole {
  id: string;
  title: string;
  department: string | null;
  openedAt: string | null;
  applicationCount: number;
}

// ── API fetch helper ──────────────────────────────────────────────────────────

function buildAnalyticsUrl(widgetType: string, config: WidgetConfig, filters: FilterValues): string {
  // Decide date range: widget-level override or dashboard filters
  const useFilters = !config.dateRange || config.dateRange === 'dashboard';

  const params: Record<string, string> = useFilters
    ? { from: filters.from, to: filters.to, months: String(filters.months) }
    : {};

  if (!useFilters && config.dateRange) {
    const now = new Date();
    const to = now.toISOString().split('T')[0];
    let from = '';
    switch (config.dateRange) {
      case '30d': { const d = new Date(now); d.setDate(d.getDate() - 30); from = d.toISOString().split('T')[0]; break; }
      case '90d': { const d = new Date(now); d.setDate(d.getDate() - 90); from = d.toISOString().split('T')[0]; break; }
      case '12m':
      default: { const d = new Date(now); d.setMonth(d.getMonth() - 12); from = d.toISOString().split('T')[0]; break; }
    }
    params.from = from; params.to = to; params.months = config.dateRange === '12m' ? '12' : '3';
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
    default: return '';
  }

  return `/api/analytics?${new URLSearchParams(params).toString()}`;
}

/** The /api/analytics/source URL for a KPI or custom card: same dates and filters as its number. */
function buildSourceUrl(widgetType: string, config: WidgetConfig, filters: FilterValues, title: string): string {
  const analyticsUrl = buildAnalyticsUrl(widgetType, config, filters);
  const params = new URLSearchParams(analyticsUrl.split('?')[1] ?? '');
  for (const key of ['metric', 'months', 'limit', 'breakdownBy']) params.delete(key);
  params.set('widgetType', widgetType);
  if (widgetType === 'custom-card') params.set('title', title);
  return `/api/analytics/source?${params.toString()}`;
}

// ── Widget-specific renderers ─────────────────────────────────────────────────

const ICONS = {
  people: (
    <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="5" r="2.25" /><path d="M1.75 13.25c.5-2.25 2.2-3.5 4.25-3.5s3.75 1.25 4.25 3.5" />
      <path d="M10.5 3a2.25 2.25 0 010 4.25M12.25 9.9c1.1.45 1.8 1.6 2 3.35" />
    </svg>
  ),
  hire: (
    <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6.5" cy="5" r="2.25" /><path d="M2 13.25c.5-2.25 2.3-3.5 4.5-3.5 1 0 1.9.25 2.6.75M12.5 9v4.5M10.25 11.25h4.5" />
    </svg>
  ),
  exit: (
    <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 4l4.5 4.5 2.5-2.5L14 11" /><path d="M10.5 11H14V7.5" />
    </svg>
  ),
  clock: (
    <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <circle cx="8" cy="8" r="6" /><path d="M8 4.75V8l2.25 1.5" />
    </svg>
  ),
  check: (
    <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6" /><path d="M5.5 8.25l1.75 1.75 3.25-3.5" />
    </svg>
  ),
};

const KPI_META: Record<string, { title: string; unit?: string; caption: string; icon: React.ReactNode }> = {
  'kpi-headcount':        { title: 'Total Headcount', caption: 'Active employees', icon: ICONS.people },
  'kpi-hires':            { title: 'Hires', caption: 'Joined in this period', icon: ICONS.hire },
  'kpi-attrition':        { title: 'Attrition Rate', unit: '%', caption: 'Of average headcount', icon: ICONS.exit },
  'kpi-time-to-fill':     { title: 'Avg Time to Fill', unit: 'days', caption: 'Role opened to hire', icon: ICONS.clock },
  'kpi-offer-acceptance': { title: 'Offer Acceptance', unit: '%', caption: 'Offers accepted', icon: ICONS.check },
};

function KpiWidget({ widgetType, data, loading }: { widgetType: string; data: number; loading: boolean }) {
  const m = KPI_META[widgetType] ?? { title: widgetType, caption: '', icon: null };
  return (
    <KpiCard
      title={m.title}
      value={data ?? 0}
      unit={m.unit}
      caption={m.caption}
      icon={m.icon}
      loading={loading}
    />
  );
}

function RecentHiresTable({ data, loading }: { data: RecentHire[]; loading: boolean }) {
  if (loading) return <div className="h-full min-h-[120px] animate-pulse rounded-xl bg-neutral-800/60" />;
  if (!data?.length) return <p className="flex h-full items-center justify-center text-sm text-neutral-500">No recent hires in this period.</p>;
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="sticky top-0 border-b border-neutral-800 bg-neutral-900 text-xs uppercase tracking-wide text-neutral-500">
            <th className="py-2 pr-4 font-medium">Name</th>
            <th className="py-2 pr-4 font-medium">Role</th>
            <th className="py-2 pr-4 font-medium">Department</th>
            <th className="py-2 font-medium">Start date</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800/70">
          {data.map((h) => (
            <tr key={h.id} className="transition hover:bg-white/[0.02]">
              <td className="py-2 pr-4 font-medium text-white">{h.fullName}</td>
              <td className="py-2 pr-4 text-neutral-400">{h.jobTitle ?? '—'}</td>
              <td className="py-2 pr-4 text-neutral-400">{h.department ?? '—'}</td>
              <td className="py-2 text-neutral-500">
                {h.startDate ? new Date(h.startDate).toLocaleDateString() : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OpenRolesTable({ data, loading }: { data: OpenRole[]; loading: boolean }) {
  if (loading) return <div className="h-full min-h-[120px] animate-pulse rounded-xl bg-neutral-800/60" />;
  if (!data?.length) return <p className="flex h-full items-center justify-center text-sm text-neutral-500">No open roles right now.</p>;
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="sticky top-0 border-b border-neutral-800 bg-neutral-900 text-xs uppercase tracking-wide text-neutral-500">
            <th className="py-2 pr-4 font-medium">Role</th>
            <th className="py-2 pr-4 font-medium">Department</th>
            <th className="py-2 pr-4 font-medium">Opened</th>
            <th className="py-2 font-medium">Applications</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800/70">
          {data.map((r) => (
            <tr key={r.id} className="transition hover:bg-white/[0.02]">
              <td className="py-2 pr-4 font-medium text-white">{r.title}</td>
              <td className="py-2 pr-4 text-neutral-400">{r.department ?? '—'}</td>
              <td className="py-2 pr-4 text-neutral-500">
                {r.openedAt ? new Date(r.openedAt).toLocaleDateString() : '—'}
              </td>
              <td className="py-2 text-teal-400">{r.applicationCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Main renderer ─────────────────────────────────────────────────────────────

interface Props {
  widget: WidgetInstance;
  filters: FilterValues;
  editMode: boolean;
  layoutId: string | null;
  onConfigure: () => void;
  onRemove: () => void;
}

export function WidgetRenderer({ widget, filters, editMode, layoutId, onConfigure, onRemove }: Props) {
  const [data, setData] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  const { widgetType, config } = widget;

  useEffect(() => {
    const url = buildAnalyticsUrl(widgetType, config, filters);
    if (!url) { setLoading(false); return; }

    setLoading(true);
    fetch(url)
      .then((r) => r.json())
      .then(setData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [widgetType, config, filters]);

  const isKpi = widgetType.startsWith('kpi-');
  const isCustom = widgetType === 'custom-card';
  const def = WIDGET_REGISTRY[widgetType];
  // KPI and custom cards carry their own title; charts and tables get a header.
  const showHeader = !isKpi && !isCustom;
  const customTitle =
    config.title ??
    WIDGET_REGISTRY['custom-card'].configSchema.metricKey?.options?.find(
      (o) => o.value === (config.metricKey ?? 'active-headcount'),
    )?.label ??
    'Custom Metric';

  const controls = editMode && (
    <div className="flex items-center gap-0.5">
      <button
        onClick={onConfigure}
        className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
        title="Configure widget"
        aria-label="Configure widget"
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="8" cy="8" r="2" />
          <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41" strokeLinecap="round" />
        </svg>
      </button>
      <button
        onClick={onRemove}
        className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 hover:bg-red-500/10 hover:text-red-400"
        title="Remove widget"
        aria-label="Remove widget"
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M2 2l8 8M10 2L2 10" />
        </svg>
      </button>
    </div>
  );

  const dragGrip = (
    <svg className="h-3.5 w-3.5 shrink-0 text-neutral-600" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
      <circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" />
      <circle cx="4" cy="9" r="1" /><circle cx="8" cy="9" r="1" />
    </svg>
  );

  return (
    <div
      className={[
        'group relative flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-gradient-to-b from-neutral-900 to-neutral-900/70 transition',
        editMode
          ? 'border-dashed border-neutral-700 hover:border-teal-500/50'
          : 'border-neutral-800/80 hover:border-neutral-700',
      ].join(' ')}
    >
      {showHeader ? (
        <div
          className={`flex shrink-0 items-start justify-between gap-3 px-5 pt-4 ${editMode ? 'widget-drag-handle cursor-grab active:cursor-grabbing' : ''}`}
        >
          <div className="flex min-w-0 items-start gap-2">
            {editMode && <span className="mt-1">{dragGrip}</span>}
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-neutral-100">{def?.name ?? widgetType}</h3>
              {def?.description && (
                <p className="mt-0.5 truncate text-xs text-neutral-500">{def.description}</p>
              )}
            </div>
          </div>
          {controls}
        </div>
      ) : (
        editMode && (
          <div className="widget-drag-handle absolute inset-x-0 top-0 z-10 flex cursor-grab items-center justify-between bg-gradient-to-b from-neutral-900 via-neutral-900/90 to-transparent px-3 py-1.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 active:cursor-grabbing">
            {dragGrip}
            {controls}
          </div>
        )
      )}

      {/* Widget content */}
      <div className={`min-h-0 flex-1 ${isKpi ? '' : isCustom ? 'overflow-hidden p-5' : 'overflow-hidden px-5 pb-4 pt-3'}`}>
        {isKpi ? (
          editMode ? (
            <KpiWidget widgetType={widgetType} data={data as number} loading={loading} />
          ) : (
            <button
              type="button"
              onClick={() => setSourceUrl(buildSourceUrl(widgetType, config, filters, ''))}
              className="block h-full w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500/60"
              title="See how this number is calculated"
            >
              <KpiWidget widgetType={widgetType} data={data as number} loading={loading} />
            </button>
          )
        ) : widgetType === 'chart-headcount-trend' ? (
          <HeadcountTrendChart data={(data as TrendPoint[] | null) ?? []} loading={loading} />
        ) : widgetType === 'chart-department-breakdown' ? (
          <DepartmentBreakdownChart data={(data as DeptPoint[] | null) ?? []} loading={loading} />
        ) : widgetType === 'chart-location-breakdown' ? (
          <LocationBreakdownChart data={(data as BreakdownPoint[] | null) ?? []} loading={loading} />
        ) : widgetType === 'chart-workforce-mix' ? (
          <WorkforceMixChart
            data={(data as BreakdownPoint[] | null) ?? []}
            loading={loading}
            breakdownBy={config.breakdownBy === 'level' ? 'level' : 'employmentType'}
          />
        ) : widgetType === 'chart-pipeline-funnel' ? (
          <PipelineFunnelChart data={(data as FunnelPoint[] | null) ?? []} loading={loading} />
        ) : widgetType === 'chart-hires-vs-attrition' ? (
          <HiresVsAttritionChart data={(data as MonthlyHAPoint[] | null) ?? []} loading={loading} />
        ) : widgetType === 'table-recent-hires' ? (
          <RecentHiresTable data={(data as RecentHire[] | null) ?? []} loading={loading} />
        ) : widgetType === 'table-open-roles' ? (
          <OpenRolesTable data={(data as OpenRole[] | null) ?? []} loading={loading} />
        ) : widgetType === 'custom-card' ? (
          <CustomCardWidget
            title={customTitle}
            data={data as MetricResult | null}
            loading={loading}
            cardId={widget.id}
            layoutId={layoutId}
            onShowSource={editMode ? undefined : () => setSourceUrl(buildSourceUrl(widgetType, config, filters, customTitle))}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-neutral-600">
            Unknown widget: {widgetType}
          </div>
        )}
      </div>
      <MetricSourceDrawer url={sourceUrl} onClose={() => setSourceUrl(null)} />
    </div>
  );
}
