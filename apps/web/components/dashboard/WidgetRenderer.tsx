'use client';

import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { KpiCard } from '@/components/analytics/KpiCard';
import { HeadcountTrendChart } from '@/components/analytics/HeadcountTrendChart';
import { DepartmentBreakdownChart } from '@/components/analytics/DepartmentBreakdownChart';
import { LocationBreakdownChart } from '@/components/analytics/LocationBreakdownChart';
import { WorkforceMixChart } from '@/components/analytics/WorkforceMixChart';
import { PipelineFunnelChart } from '@/components/analytics/PipelineFunnelChart';
import { HiresVsAttritionChart } from '@/components/analytics/HiresVsAttritionChart';
import { HeadcountBridgeChart, HiresAttritionRateChart, RetentionCohortsChart, type Cohorts, type FlowMonth } from '@/components/analytics/FlowCharts';
import { BellIcon } from '@/components/alerts/BellIcon';
import { CustomCardWidget } from '@/components/dashboard/CustomCardWidget';
import { MetricSourceDrawer } from '@/components/dashboard/MetricSourceDrawer';
import type { TrendPoint } from '@/components/analytics/HeadcountTrendChart';
import type { DeptPoint } from '@/components/analytics/DepartmentBreakdownChart';
import type { BreakdownPoint } from '@/components/analytics/LocationBreakdownChart';
import type { FunnelPoint } from '@/components/analytics/PipelineFunnelChart';
import type { MonthlyHAPoint } from '@/components/analytics/HiresVsAttritionChart';
import type { CardAlerts } from '@/components/dashboard/useCardAlerts';
import type { FilterNote, MetricResult } from '@koora/analytics';
import { widgetLabel } from '@koora/agent/layout';
import { WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';
import { analyticsParams, filterNotes, filterSelection, ignoresFilters, toggleFilter, withFilter } from '@/lib/widgets/query';
import { partFilterKey, seriesFilterKey, withAllParts } from '@/lib/widgets/parts';
import { compactVisual, type ChartType } from '@koora/agent/visual';
import { meetsTarget, readTarget, type Target } from '@koora/agent/target';
import { TargetBadge } from '@/components/analytics/TargetBadge';
import type { SelectPart } from '@/components/analytics/chartSelection';
import { FilterBadges } from '@/components/analytics/FilterBadges';
import { useDates } from '@/components/DatePrefsProvider';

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
  /** People the role hires (K3); missing from answers cached before it. */
  openings?: number;
}

// ── API fetch helper ──────────────────────────────────────────────────────────

function buildAnalyticsUrl(widgetType: string, config: WidgetConfig, filters: FilterValues): string {
  const params = analyticsParams(widgetType, config, filters);
  return params ? `/api/analytics?${params.toString()}` : '';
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

interface Loaded {
  data: unknown;
  /** The same breakdown without its own filter, so the parts not chosen stay clickable. */
  all?: unknown;
  /** Dashboard filters the server could not apply to a built-in widget. */
  notes: FilterNote[];
}

/** Reads one answer, with the notes /api/analytics sends in a header. Throws on an error answer. */
async function readAnswer(url: string, signal: AbortSignal): Promise<Loaded> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  const header = res.headers.get('x-koora-filter-notes');
  return { data: await res.json(), notes: header ? (JSON.parse(decodeURIComponent(header)) as FilterNote[]) : [] };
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

const KPI_META: Record<string, { title: string; unit?: string; caption: string; empty?: string; icon: React.ReactNode }> = {
  'kpi-headcount':        { title: 'Total Headcount', caption: 'Active employees', icon: ICONS.people },
  'kpi-hires':            { title: 'Hires', caption: 'Joined in this period', icon: ICONS.hire },
  'kpi-attrition':        { title: 'Attrition Rate', unit: '%', caption: 'Of average headcount', icon: ICONS.exit },
  'kpi-time-to-fill':     { title: 'Avg Time to Fill', unit: 'days', caption: 'Role opened to hire', empty: 'No roles filled in this period', icon: ICONS.clock },
  'kpi-offer-acceptance': { title: 'Offer Acceptance', unit: '%', caption: 'Offers accepted', empty: 'No offers in this period', icon: ICONS.check },
};

function KpiWidget({ widgetType, data, loading, notes, target }: { widgetType: string; data: number | null; loading: boolean; notes: FilterNote[]; target?: Target }) {
  const m = KPI_META[widgetType] ?? { title: widgetType, caption: '', icon: null };
  // Nothing measured (null) is shown as a dash and not judged; a true 0 is (K7).
  const judged = typeof data === 'number';
  const unit = m.unit === '%' ? '%' : m.unit ? ` ${m.unit}` : '';
  return (
    <KpiCard
      title={m.title}
      value={typeof data === 'number' ? data : null}
      unit={m.unit}
      caption={m.caption}
      emptyCaption={m.empty ?? 'No data in this period'}
      icon={m.icon}
      badge={<FilterBadges notes={notes} />}
      status={
        target && (
          <TargetBadge status={judged ? { met: meetsTarget(data, target) } : {}} targetLabel={`${target.value.toLocaleString()}${unit}`} />
        )
      }
      loading={loading}
    />
  );
}

function RecentHiresTable({ data, loading }: { data: RecentHire[]; loading: boolean }) {
  const dates = useDates();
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
                {h.startDate ? dates.day(h.startDate) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OpenRolesTable({ data, loading }: { data: OpenRole[]; loading: boolean }) {
  const dates = useDates();
  if (loading) return <div className="h-full min-h-[120px] animate-pulse rounded-xl bg-neutral-800/60" />;
  if (!data?.length) return <p className="flex h-full items-center justify-center text-sm text-neutral-500">No open roles right now.</p>;
  const positions = data.reduce((sum, r) => sum + (r.openings ?? 1), 0);
  return (
    <div className="h-full overflow-auto">
      <p className="mb-2 text-xs text-neutral-500">
        {data.length} {data.length === 1 ? 'role' : 'roles'}, {positions} {positions === 1 ? 'position' : 'positions'}
      </p>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="sticky top-0 border-b border-neutral-800 bg-neutral-900 text-xs uppercase tracking-wide text-neutral-500">
            <th className="py-2 pr-4 font-medium">Role</th>
            <th className="py-2 pr-4 font-medium">Department</th>
            <th className="py-2 pr-4 font-medium">Opened</th>
            <th className="py-2 pr-4 font-medium">Positions</th>
            <th className="py-2 font-medium">Applications</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800/70">
          {data.map((r) => (
            <tr key={r.id} className="transition hover:bg-white/[0.02]">
              <td className="py-2 pr-4 font-medium text-white">{r.title}</td>
              <td className="py-2 pr-4 text-neutral-400">{r.department ?? '—'}</td>
              <td className="py-2 pr-4 text-neutral-500">
                {r.openedAt ? dates.day(r.openedAt) : '—'}
              </td>
              <td className="py-2 pr-4 text-neutral-400">{r.openings ?? 1}</td>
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
  onConfigure?: () => void;
  onRemove?: () => void;
  /** Fetch the widget's data from here instead of /api/analytics (shared views, F4.3). */
  dataUrl?: string;
  /** A static copy (shared view or PDF): no source drawer and no "Explain this". */
  readOnly?: boolean;
  /** Charts can be clicked and switched: the live dashboard, not while editing or previewing. */
  interactive?: boolean;
  /** Filters the whole dashboard after a click on a chart. */
  onFiltersChange?: (filters: FilterValues) => void;
  /** Saves a chart switched from the card. Without it (a Viewer) the switch lasts for this visit only. */
  onConfigChange?: (config: WidgetConfig) => void;
  /** Opens Ask Koora on this card. */
  onAsk?: () => void;
  /** Whether alerts can come from this card (A1), and whether the person looking at it muted them. */
  alerts?: CardAlerts;
  onMute?: (muted: boolean) => void;
  /** Called once the widget's data has arrived or failed, so a PDF waits for every widget. */
  onLoaded?: () => void;
}

/** A button in the corner of a card, there when the pointer or the keyboard is on it, and always on a touch screen. */
const CORNER_BUTTON =
  'flex h-7 w-7 items-center justify-center rounded-lg border bg-neutral-900 opacity-0 shadow-lg transition focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100';
/** Where they are always there they get room of their own: under the icon of a number card, below a chart. The smallest cards have none to give. */
const KPI_CORNER = '[@media(hover:none)]:bottom-auto [@media(hover:none)]:right-5 [@media(hover:none)]:top-[58px]';
const ROOM_FOR_CORNER = '[@media(hover:none)]:pb-11';

/** The card's subtitle; the trend chart names its real number of months (K14). */
export function cardDescription(widgetType: string, description: string, config: WidgetConfig, filters: FilterValues): string {
  if (widgetType !== 'chart-headcount-trend') return description;
  const months = Number(analyticsParams(widgetType, config, filters)?.get('months') ?? filters.months);
  return `Headcount over the last ${months === 1 ? 'month' : `${months} months`}, as a line chart.`;
}

export function WidgetRenderer({ widget, filters, editMode, layoutId, onConfigure, onRemove, dataUrl, readOnly = false, interactive = false, onFiltersChange, onConfigChange, onAsk, alerts, onMute, onLoaded }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [localChart, setLocalChart] = useState<ChartType | null>(null);
  const [loading, setLoading] = useState(true);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);

  const { widgetType, config } = widget;

  // The query as text: restyling or moving a card gives the same one, and so no new request.
  // Only charts of single values ask for something more, so switching to one from the card does too.
  const visual = localChart ? { ...config.visual, chart: localChart } : config.visual;
  const url = dataUrl ?? buildAnalyticsUrl(widgetType, { ...config, visual }, filters);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    if (!url) { setLoading(false); onLoadedRef.current?.(); return; }
    const controller = new AbortController();
    const { signal } = controller;

    void (async () => {
      setLoading(true);
      setFailed(false);
      try {
        const answer = await readAnswer(url, signal);
        const keys = dataUrl || ignoresFilters(widgetType, config)
          ? []
          : [partFilterKey(widgetType, config, answer.data), seriesFilterKey(widgetType, answer.data)].filter((k): k is string => k !== null);
        if (keys.some((k) => filterSelection(filters, k).length)) {
          // Without this second answer the chart still works; it only shows fewer parts.
          const all = await readAnswer(buildAnalyticsUrl(widgetType, config, keys.reduce((f, k) => withFilter(f, k, []), filters)), signal).catch(() => null);
          if (all) answer.all = all.data;
        }
        if (!signal.aborted) setLoaded(answer);
      } catch (err) {
        if (signal.aborted) return;
        console.error(err);
        setLoaded(null);
        setFailed(true);
      } finally {
        if (!signal.aborted) {
          setLoading(false);
          onLoadedRef.current?.();
        }
      }
    })();
    return () => controller.abort();
    // `url` carries everything of the config and filters that changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // What was last drawn stays up, faded, while new numbers load.
  const key = ignoresFilters(widgetType, config) ? null : partFilterKey(widgetType, config, loaded?.data);
  const selected = key && !dataUrl ? filterSelection(filters, key) : [];
  const seriesKey = ignoresFilters(widgetType, config) ? null : seriesFilterKey(widgetType, loaded?.data);
  const selectedSeries = seriesKey && !dataUrl ? filterSelection(filters, seriesKey) : [];
  const data =
    loaded && (selected.length || selectedSeries.length)
      ? withAllParts(widgetType, { ...config, visual }, loaded.data, loaded.all, selected, selectedSeries)
      : (loaded?.data ?? null);
  const firstLoad = loading && !loaded;
  const selectBy = (k: string | null): SelectPart | undefined =>
    interactive && k && onFiltersChange ? (label, add) => onFiltersChange(toggleFilter(filters, k, label, add)) : undefined;
  const onSelect = selectBy(key);
  const selection = { selected, onSelect };

  function changeChart(chart: ChartType) {
    if (!onConfigChange) {
      setLocalChart(chart);
      return;
    }
    const next = { ...config, visual: compactVisual({ ...config.visual, chart }) };
    if (!next.visual) delete next.visual;
    onConfigChange(next);
  }

  const muted = alerts === 'muted';
  const notes: FilterNote[] = [
    ...filterNotes(widgetType, config),
    ...(loaded?.notes ?? []),
    ...(muted ? [{ badge: 'Alerts muted', detail: 'You get no alerts about what this card shows. Your colleagues still do.', info: true as const }] : []),
  ];
  const isKpi = widgetType.startsWith('kpi-');
  const isCustom = widgetType === 'custom-card';
  const def = WIDGET_REGISTRY[widgetType];
  // KPI and custom cards carry their own title; charts and tables get a header.
  const showHeader = !isKpi && !isCustom;
  const customTitle = widgetLabel(widget);
  const mutable = Boolean(onMute && alerts && alerts !== 'never');
  const corner = !editMode && (mutable || Boolean(onAsk));
  const shownTitle = isKpi ? KPI_META[widgetType]?.title : isCustom ? customTitle : (def?.name ?? 'this card');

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
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="truncate text-sm font-semibold text-neutral-100">{def?.name ?? widgetType}</h3>
                <FilterBadges notes={notes} />
              </div>
              {def?.description && (
                <p className="mt-0.5 truncate text-xs text-neutral-500">{cardDescription(widgetType, def.description, config, filters)}</p>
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
      <div aria-busy={loading} className={`min-h-0 flex-1 transition-opacity ${loading && loaded ? 'opacity-50' : ''} ${isKpi ? '' : isCustom ? 'overflow-hidden p-5' : 'overflow-hidden px-5 pb-4 pt-3'} ${corner && !isKpi && widget.h > 2 ? ROOM_FOR_CORNER : ''}`}>
        {failed ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center px-4 text-center">
            <p className="text-sm text-neutral-300">{isKpi ? KPI_META[widgetType]?.title : isCustom ? customTitle : ''}</p>
            <p className="mt-1 text-xs text-neutral-500">Could not load this card. Refresh the page to try again.</p>
          </div>
        ) : isKpi ? (
          editMode || readOnly ? (
            <KpiWidget widgetType={widgetType} data={data as number | null} loading={firstLoad} notes={notes} target={readTarget(config.target)} />
          ) : (
            <button
              type="button"
              onClick={() => setSourceUrl(buildSourceUrl(widgetType, config, filters, ''))}
              className="block h-full w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500/60"
              title="See how this number is calculated"
            >
              <KpiWidget widgetType={widgetType} data={data as number | null} loading={firstLoad} notes={notes} target={readTarget(config.target)} />
            </button>
          )
        ) : widgetType === 'chart-headcount-trend' ? (
          <HeadcountTrendChart data={(data as TrendPoint[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'chart-department-breakdown' ? (
          <DepartmentBreakdownChart data={(data as DeptPoint[] | null) ?? []} loading={firstLoad} {...selection} />
        ) : widgetType === 'chart-location-breakdown' ? (
          <LocationBreakdownChart data={(data as BreakdownPoint[] | null) ?? []} loading={firstLoad} {...selection} />
        ) : widgetType === 'chart-workforce-mix' ? (
          <WorkforceMixChart
            data={(data as BreakdownPoint[] | null) ?? []}
            loading={firstLoad}
            breakdownBy={config.breakdownBy === 'level' ? 'level' : 'employmentType'}
            {...selection}
          />
        ) : widgetType === 'chart-pipeline-funnel' ? (
          <PipelineFunnelChart data={(data as FunnelPoint[] | null) ?? []} loading={firstLoad} {...selection} />
        ) : widgetType === 'chart-hires-vs-attrition' ? (
          <HiresVsAttritionChart data={(data as MonthlyHAPoint[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'chart-headcount-bridge' ? (
          <HeadcountBridgeChart data={(data as FlowMonth[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'chart-hires-attrition-rate' ? (
          <HiresAttritionRateChart data={(data as FlowMonth[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'chart-retention-cohorts' ? (
          <RetentionCohortsChart data={data as Cohorts | null} loading={firstLoad} />
        ) : widgetType === 'table-recent-hires' ? (
          <RecentHiresTable data={(data as RecentHire[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'table-open-roles' ? (
          <OpenRolesTable data={(data as OpenRole[] | null) ?? []} loading={firstLoad} />
        ) : widgetType === 'custom-card' ? (
          <CustomCardWidget
            title={customTitle}
            data={data as MetricResult | null}
            loading={firstLoad}
            cardId={readOnly ? undefined : widget.id}
            layoutId={layoutId}
            notes={notes}
            filters={filters}
            visual={visual}
            fixedData={Boolean(dataUrl)}
            target={readTarget(config.target)}
            {...selection}
            selectedSeries={selectedSeries}
            onSelectSeries={selectBy(seriesKey)}
            pointMenu={interactive}
            onFilterBy={
              interactive && onFiltersChange && !ignoresFilters(widgetType, config)
                ? (k, value) => onFiltersChange(withFilter(filters, k, [value]))
                : undefined
            }
            onChartChange={interactive ? changeChart : undefined}
            onShowSource={editMode || readOnly ? undefined : () => setSourceUrl(buildSourceUrl(widgetType, config, filters, customTitle))}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-neutral-600">
            Unknown widget: {widgetType}
          </div>
        )}
      </div>
      {corner && (
        <div className={`absolute bottom-2 right-2 z-10 flex gap-1.5 ${isKpi ? KPI_CORNER : ''}`}>
          {mutable && (
            <button
              type="button"
              onClick={() => onMute?.(!muted)}
              aria-pressed={muted}
              title={muted ? 'Get alerts from this card again' : 'Mute alerts from this card'}
              aria-label={`Mute alerts from ${shownTitle}`}
              className={`${CORNER_BUTTON} border-neutral-700 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200`}
            >
              <BellIcon muted={muted} className="h-3.5 w-3.5" />
            </button>
          )}
          {onAsk && (
            <button
              type="button"
              onClick={onAsk}
              title="Ask Koora to change this card"
              aria-label={`Ask Koora to change ${shownTitle}`}
              className={`${CORNER_BUTTON} border-teal-500/30 text-teal-300 hover:border-teal-400/60 hover:text-teal-200`}
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 1.75l1.4 3.6 3.6 1.4-3.6 1.4L8 11.75l-1.4-3.6-3.6-1.4 3.6-1.4z" />
              </svg>
            </button>
          )}
        </div>
      )}
      {!readOnly && <MetricSourceDrawer url={sourceUrl} onClose={() => setSourceUrl(null)} />}
    </div>
  );
}
