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

  // ── Empty state ──────────────────────────────────────────────────────────────

  if (isEmpty) {
    return (
      <div className="flex flex-col gap-6 lg:flex-row">
        <DashboardSidebar layouts={layouts} currentLayoutId={currentLayoutId} filters={filters} />

        <div className="min-w-0 flex-1 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <FilterBar departments={departments} initial={filters} onApply={handleFiltersApply} />
            <button
              onClick={() => setCopilotOpen(true)}
              className="flex items-center gap-2 rounded-full border border-teal-500/40 bg-teal-500/10 px-4 py-2 text-sm font-medium text-teal-400 transition hover:bg-teal-500/20"
            >
              <svg className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8z" />
              </svg>
              Ask a question
            </button>
          </div>

          <div className="flex flex-col items-center gap-6 rounded-2xl border border-dashed border-neutral-800 py-20 text-center">
            <div>
              <p className="text-lg font-semibold text-neutral-300">Build your first dashboard</p>
              <p className="mt-2 max-w-sm text-sm text-neutral-500">
                Start from a template or add individual widgets to build the view your team needs.
              </p>
            </div>

            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={() => setWidgets(makeDefaultLayout().widgets)}
                className="rounded-full bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-500"
              >
                Use starter template
              </button>
            </div>

            <div className="flex flex-wrap justify-center gap-4">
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
                    className="flex flex-col items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900 p-4 text-center hover:border-neutral-700"
                  >
                    <span className="text-sm font-medium text-white">{def.name}</span>
                    <span className="text-xs text-neutral-500">{def.description}</span>
                    <span className="mt-1 text-xs text-teal-500">Add →</span>
                  </button>
                );
              })}
            </div>
          </div>

          <AICopilot
            open={copilotOpen}
            onClose={() => setCopilotOpen(false)}
            organisationId={organisationId}
            onAddWidget={handleCopilotAddWidget}
          />
        </div>
      </div>
    );
  }

  // ── Populated dashboard ──────────────────────────────────────────────────────

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <DashboardSidebar layouts={layouts} currentLayoutId={currentLayoutId} filters={filters} />

      <div className="min-w-0 flex-1 space-y-4">
        {/* Header row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterBar
            departments={departments}
            initial={filters}
            onApply={handleFiltersApply}
          />
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCopilotOpen(true)}
              className="flex items-center gap-2 rounded-full border border-teal-500/40 bg-teal-500/10 px-4 py-2 text-sm font-medium text-teal-400 transition hover:bg-teal-500/20"
            >
              <svg className="h-4 w-4" viewBox="0 0 16 16" fill="currentColor">
                <path d="M8 1.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM0 8a8 8 0 1116 0A8 8 0 010 8z" />
              </svg>
              Ask a question
            </button>
          </div>
        </div>

        {/* Canvas */}
        <DashboardCanvas
          widgets={widgets}
          onWidgetsChange={setWidgets}
          layoutId={currentLayoutId}
          onLayoutIdChange={setCurrentLayoutId}
          filters={filters}
        />

        {/* Copilot */}
        <AICopilot
          open={copilotOpen}
          onClose={() => setCopilotOpen(false)}
          organisationId={organisationId}
          onAddWidget={handleCopilotAddWidget}
        />

        <p className="text-right text-xs text-neutral-700">
          Data as of {new Date(updatedAt).toLocaleString()}
        </p>
      </div>
    </div>
  );
}
