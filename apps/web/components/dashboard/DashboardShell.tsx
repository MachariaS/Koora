'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DashboardCanvas } from './DashboardCanvas';
import { AICopilot } from './AICopilot';
import { DashboardSidebar } from './DashboardSidebar';
import type { SidebarLayout } from './DashboardSidebar';
import { FilterBar } from '@/components/analytics/FilterBar';
import type { WidgetInstance, LayoutConfig } from '@/lib/widgets/registry';
import { makeDefaultLayout, newWidgetId, WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';

interface Props {
  initialLayout: LayoutConfig | null;
  layoutId: string | null;
  initialFilters: FilterValues;
  departments: string[];
  organisationId: string;
  updatedAt: string;
  layouts: SidebarLayout[];
}

const STARTER_WIDGETS = [
  'kpi-headcount',
  'chart-headcount-trend',
  'chart-department-breakdown',
] as const;

export function DashboardShell({
  initialLayout,
  layoutId,
  initialFilters,
  departments,
  organisationId,
  updatedAt,
  layouts,
}: Props) {
  const router = useRouter();
  const [filters, setFilters] = useState<FilterValues>(initialFilters);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [widgets, setWidgets] = useState<WidgetInstance[]>(
    initialLayout?.widgets ?? [],
  );
  const [currentLayoutId, setCurrentLayoutId] = useState<string | null>(layoutId);

  const handleFiltersApply = useCallback(
    async (values: FilterValues) => {
      setFilters(values);
      const params = new URLSearchParams({
        from: values.from,
        to: values.to,
        months: String(values.months),
        ...(values.departments[0] && { department: values.departments[0] }),
      });
      router.replace(`/dashboard?${params.toString()}`, { scroll: false });
    },
    [router],
  );

  const handleCopilotAddWidget = useCallback((widget: WidgetInstance) => {
    // Place at bottom of current layout
    const maxY = widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
    setWidgets((prev) => [...prev, { ...widget, y: maxY }]);
  }, [widgets]);

  const isEmpty = widgets.length === 0;
  const currentName = layouts.find((l) => l.id === currentLayoutId)?.name ?? 'My Dashboard';

  const filterBar = (
    <FilterBar departments={departments} initial={filters} onApply={handleFiltersApply} />
  );

  const header = (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">People analytics</p>
        <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight text-white">{currentName}</h1>
        <p className="mt-1 text-xs text-neutral-500">
          Updated {new Date(updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      </div>
      <button
        onClick={() => setCopilotOpen(true)}
        className="group flex items-center gap-2 rounded-xl border border-teal-500/30 bg-gradient-to-b from-teal-500/15 to-teal-500/5 px-4 py-2 text-sm font-medium text-teal-300 shadow-[0_0_24px_-8px_rgba(45,212,191,0.5)] transition hover:border-teal-400/50 hover:text-teal-200"
      >
        <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M8 1.75l1.4 3.6 3.6 1.4-3.6 1.4L8 11.75l-1.4-3.6-3.6-1.4 3.6-1.4z" />
          <path d="M12.75 11l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />
        </svg>
        Ask Koora
      </button>
    </div>
  );

  const copilot = (
    <AICopilot
      open={copilotOpen}
      onClose={() => setCopilotOpen(false)}
      organisationId={organisationId}
      onAddWidget={handleCopilotAddWidget}
    />
  );

  return (
    <div className="flex flex-col gap-8 lg:flex-row">
      <DashboardSidebar layouts={layouts} currentLayoutId={currentLayoutId} filters={filters} />

      <div className="min-w-0 flex-1 space-y-6">
        {header}

        {isEmpty ? (
          <>
            {filterBar}
            <div className="flex flex-col items-center gap-6 rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/30 px-6 py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-500/10 text-teal-400 ring-1 ring-teal-500/20">
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
                  <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" /><path d="M17.5 14v7M14 17.5h7" strokeLinecap="round" />
                </svg>
              </div>
              <div>
                <p className="text-lg font-semibold text-white">Build your first dashboard</p>
                <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">
                  Start from a template, or pick a single widget and grow it from there.
                </p>
              </div>

              <button
                onClick={() => setWidgets(makeDefaultLayout().widgets)}
                className="rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-500"
              >
                Use starter template
              </button>

              <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-3">
                {STARTER_WIDGETS.map((wt) => {
                  const def = WIDGET_REGISTRY[wt];
                  if (!def) return null;
                  return (
                    <button
                      key={wt}
                      onClick={() => {
                        setWidgets([{
                          id: newWidgetId(),
                          widgetType: wt,
                          x: 0, y: 0,
                          w: def.defaultSize.w,
                          h: def.defaultSize.h,
                          config: {},
                        }]);
                      }}
                      className="group flex flex-col items-start gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-4 text-left transition hover:border-teal-500/40"
                    >
                      <span className="text-sm font-medium text-white">{def.name}</span>
                      <span className="text-xs leading-relaxed text-neutral-500">{def.description}</span>
                      <span className="mt-2 text-xs font-medium text-teal-500 group-hover:text-teal-400">Add widget →</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <DashboardCanvas
            widgets={widgets}
            onWidgetsChange={setWidgets}
            layoutId={currentLayoutId}
            onLayoutIdChange={setCurrentLayoutId}
            filters={filters}
            toolbar={filterBar}
          />
        )}

        {copilot}
      </div>
    </div>
  );
}
