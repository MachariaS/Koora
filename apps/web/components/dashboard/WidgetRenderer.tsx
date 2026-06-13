'use client';

import { useEffect, useState } from 'react';
import { KpiCard } from '@/components/analytics/KpiCard';
import { HeadcountTrendChart } from '@/components/analytics/HeadcountTrendChart';
import { DepartmentBreakdownChart } from '@/components/analytics/DepartmentBreakdownChart';
import { LocationBreakdownChart } from '@/components/analytics/LocationBreakdownChart';
import { WorkforceMixChart } from '@/components/analytics/WorkforceMixChart';
import { PipelineFunnelChart } from '@/components/analytics/PipelineFunnelChart';
import { HiresVsAttritionChart } from '@/components/analytics/HiresVsAttritionChart';
import { CustomCardWidget } from '@/components/dashboard/CustomCardWidget';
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

// ── Widget-specific renderers ─────────────────────────────────────────────────

function KpiWidget({ widgetType, data, loading }: { widgetType: string; data: number; loading: boolean }) {
  const meta: Record<string, { title: string; unit?: string }> = {
    'kpi-headcount':        { title: 'Total Headcount' },
    'kpi-hires':            { title: 'Hires (period)' },
    'kpi-attrition':        { title: 'Attrition Rate', unit: '%' },
    'kpi-time-to-fill':     { title: 'Avg Time to Fill', unit: 'days' },
    'kpi-offer-acceptance': { title: 'Offer Acceptance', unit: '%' },
  };
  const m = meta[widgetType] ?? { title: widgetType };
  return <KpiCard title={m.title} value={data ?? 0} unit={m.unit} loading={loading} />;
}

function RecentHiresTable({ data, loading }: { data: RecentHire[]; loading: boolean }) {
  if (loading) return <div className="h-48 animate-pulse rounded-xl bg-neutral-800" />;
  if (!data?.length) return <p className="text-sm text-neutral-500">No recent hires.</p>;
  return (
    <div className="overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-neutral-800 text-xs text-neutral-500">
            <th className="py-2 pr-4 font-medium">Name</th>
            <th className="py-2 pr-4 font-medium">Role</th>
            <th className="py-2 pr-4 font-medium">Department</th>
            <th className="py-2 font-medium">Start date</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {data.map((h) => (
            <tr key={h.id}>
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
  if (loading) return <div className="h-48 animate-pulse rounded-xl bg-neutral-800" />;
  if (!data?.length) return <p className="text-sm text-neutral-500">No open roles.</p>;
  return (
    <div className="overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-neutral-800 text-xs text-neutral-500">
            <th className="py-2 pr-4 font-medium">Role</th>
            <th className="py-2 pr-4 font-medium">Department</th>
            <th className="py-2 pr-4 font-medium">Opened</th>
            <th className="py-2 font-medium">Applications</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {data.map((r) => (
            <tr key={r.id}>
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

  return (
    <div className="flex h-full w-full flex-col overflow-hidden rounded-2xl bg-neutral-900 ring-1 ring-neutral-800">
      {/* Edit-mode toolbar */}
      {editMode && (
        <div className="widget-drag-handle flex shrink-0 cursor-grab items-center justify-between px-4 py-2 active:cursor-grabbing">
          <span className="flex items-center gap-1.5 text-xs text-neutral-500">
            <svg className="h-3 w-3" viewBox="0 0 12 12" fill="currentColor">
              <circle cx="4" cy="3" r="1" /><circle cx="8" cy="3" r="1" />
              <circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" />
              <circle cx="4" cy="9" r="1" /><circle cx="8" cy="9" r="1" />
            </svg>
            Drag to move
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={onConfigure}
              className="flex h-6 w-6 items-center justify-center rounded text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
              title="Configure widget"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="8" cy="8" r="2" />
                <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.41 1.41M11.54 11.54l1.41 1.41M3.05 12.95l1.41-1.41M11.54 4.46l1.41-1.41" strokeLinecap="round" />
              </svg>
            </button>
            <button
              onClick={onRemove}
              className="flex h-6 w-6 items-center justify-center rounded text-neutral-500 hover:bg-red-900/40 hover:text-red-400"
              title="Remove widget"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M2 2l8 8M10 2L2 10" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Widget content */}
      <div className={`min-h-0 flex-1 ${isKpi ? '' : 'overflow-hidden p-4'}`}>
        {isKpi ? (
          <KpiWidget widgetType={widgetType} data={data as number} loading={loading} />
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
          <div className="p-4">
            <p className="mb-3 text-sm font-semibold text-neutral-300">Recent Hires</p>
            <RecentHiresTable data={(data as RecentHire[] | null) ?? []} loading={loading} />
          </div>
        ) : widgetType === 'table-open-roles' ? (
          <div className="p-4">
            <p className="mb-3 text-sm font-semibold text-neutral-300">Open Roles</p>
            <OpenRolesTable data={(data as OpenRole[] | null) ?? []} loading={loading} />
          </div>
        ) : widgetType === 'custom-card' ? (
          <CustomCardWidget
            title={
              config.title ??
              WIDGET_REGISTRY['custom-card'].configSchema.metricKey?.options?.find(
                (o) => o.value === (config.metricKey ?? 'active-headcount'),
              )?.label ??
              'Custom Metric'
            }
            data={data as MetricResult | null}
            loading={loading}
            cardId={widget.id}
            layoutId={layoutId}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-neutral-600">
            Unknown widget: {widgetType}
          </div>
        )}
      </div>
    </div>
  );
}
