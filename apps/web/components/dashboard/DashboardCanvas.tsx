'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { GridLayout } from 'react-grid-layout';
import type { Layout } from 'react-grid-layout';
import { WidgetRenderer } from './WidgetRenderer';
import { WidgetPicker } from './WidgetPicker';
import { WidgetConfigModal } from './WidgetConfigModal';
import { CustomCardBuilder } from './CustomCardBuilder';
import type { WidgetInstance, WidgetConfig, LayoutConfig } from '@/lib/widgets/registry';
import { WIDGET_REGISTRY, newWidgetId } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';
import type { PreviewBadge } from '@koora/agent/layout';

interface Props {
  widgets: WidgetInstance[];
  onWidgetsChange: (widgets: WidgetInstance[]) => void;
  layoutId: string | null;
  onLayoutIdChange: (id: string) => void;
  filters: FilterValues;
  /** Clicking part of a chart filters the whole dashboard. */
  onFiltersChange?: (filters: FilterValues) => void;
  /** Rendered at the left of the canvas toolbar (e.g. the filter bar). */
  toolbar?: ReactNode;
  /** An agent change being previewed: shown read-only, never saved. */
  preview?: { widgets: WidgetInstance[]; badges: Record<string, PreviewBadge> } | null;
  /** Rendered at the right of the toolbar, before the edit button. */
  actions?: ReactNode;
  /** A Viewer (O3): no edit button, and nothing is ever saved. */
  readOnly?: boolean;
  /** Opens Ask Koora on one card. */
  onAskAbout?: (widgetId: string) => void;
}

const BADGE_STYLE: Record<PreviewBadge, { ring: string; chip: string; label: string }> = {
  added: { ring: 'ring-2 ring-emerald-500/70', chip: 'bg-emerald-500 text-emerald-950', label: 'New' },
  changed: { ring: 'ring-2 ring-amber-400/70', chip: 'bg-amber-400 text-amber-950', label: 'Changed' },
  removed: { ring: 'ring-2 ring-red-500/70 opacity-50 grayscale', chip: 'bg-red-500 text-white', label: 'Removed' },
};

export function DashboardCanvas({
  widgets: savedWidgets,
  onWidgetsChange,
  layoutId,
  onLayoutIdChange,
  filters,
  onFiltersChange,
  toolbar,
  preview,
  actions,
  readOnly = false,
  onAskAbout,
}: Props) {
  const [editModeState, setEditMode] = useState(false);
  const previewing = Boolean(preview);
  const editMode = editModeState && !previewing && !readOnly;
  const widgets = preview?.widgets ?? savedWidgets;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [configTarget, setConfigTarget] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  // ── Container width ──────────────────────────────────────────────────────────

  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(1200);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // ── Layout items for react-grid-layout v2 ───────────────────────────────────

  const layoutItems: Layout = widgets.map((w) => {
    const def = WIDGET_REGISTRY[w.widgetType];
    return {
      i: w.id,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      minW: def?.minSize?.w ?? 2,
      minH: def?.minSize?.h ?? 2,
    };
  });

  // ── Handlers ─────────────────────────────────────────────────────────────────

  const handleLayoutChange = useCallback(
    (newLayout: Layout) => {
      if (previewing) return;
      const updated = widgets.map((w) => {
        const item = newLayout.find((l) => l.i === w.id);
        if (!item) return w;
        return { ...w, x: item.x, y: item.y, w: item.w, h: item.h };
      });
      onWidgetsChange(updated);
    },
    [widgets, onWidgetsChange, previewing],
  );

  const handleAddWidget = useCallback(
    (widgetType: string) => {
      const def = WIDGET_REGISTRY[widgetType];
      if (!def) return;
      const maxY = widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
      const newWidget: WidgetInstance = {
        id: newWidgetId(),
        widgetType,
        x: 0,
        y: maxY,
        w: def.defaultSize.w,
        h: def.defaultSize.h,
        config: {},
      };
      onWidgetsChange([...widgets, newWidget]);
      setPickerOpen(false);
    },
    [widgets, onWidgetsChange],
  );

  const handleRemoveWidget = useCallback(
    (id: string) => onWidgetsChange(widgets.filter((w) => w.id !== id)),
    [widgets, onWidgetsChange],
  );

  const handleUpdateConfig = useCallback(
    (id: string, config: WidgetConfig) => {
      onWidgetsChange(widgets.map((w) => (w.id === id ? { ...w, config } : w)));
      setConfigTarget(null);
    },
    [widgets, onWidgetsChange],
  );

  const saveLayout = useCallback(async () => {
    setSaving(true);
    setSaveMsg('Saving…');
    const layoutConfig: LayoutConfig = { widgets: savedWidgets };
    try {
      const res = await fetch('/api/dashboard/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layoutConfig, ...(layoutId && { id: layoutId }) }),
      });
      if (!res.ok) throw new Error('Save failed');
      const data = (await res.json()) as { layout: { id: string } };
      if (!layoutId && data.layout?.id) {
        onLayoutIdChange(data.layout.id);
      }
      setSaveMsg('Draft saved');
      setTimeout(() => setSaveMsg(null), 2000);
    } catch {
      setSaveMsg('Save failed.');
    } finally {
      setSaving(false);
    }
  }, [savedWidgets, layoutId, onLayoutIdChange]);

  // Autosave drafts shortly after any layout change (including picking a
  // starter template from the empty state), so navigating away never loses
  // in-progress edits.
  useEffect(() => {
    if (readOnly) return;
    const timeout = setTimeout(() => { void saveLayout(); }, 1500);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedWidgets]);

  const configWidget = configTarget ? widgets.find((w) => w.id === configTarget) : null;

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="relative" ref={containerRef}>
      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">{toolbar}</div>
        <div className="flex items-center gap-2">
          {saveMsg && (
            <span
              className={`text-xs ${
                saveMsg === 'Save failed.'
                  ? 'text-red-400'
                  : saveMsg === 'Saving…'
                    ? 'text-neutral-500'
                    : 'text-emerald-400'
              }`}
            >
              {saveMsg}
            </span>
          )}
          {actions}
          {editMode && (
            <>
              <button
                onClick={saveLayout}
                disabled={saving}
                className="h-[38px] rounded-xl border border-neutral-800 px-3 text-xs font-medium text-neutral-300 hover:border-neutral-700 hover:text-white disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                onClick={() => setPickerOpen(true)}
                className="flex h-[38px] items-center gap-1.5 rounded-xl bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-500"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M8 2v12M2 8h12" />
                </svg>
                Add widget
              </button>
            </>
          )}
          {!previewing && !readOnly && <button
            onClick={() => { setEditMode((e) => !e); if (pickerOpen) setPickerOpen(false); }}
            aria-pressed={editMode}
            className={[
              'flex h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition',
              editMode
                ? 'border-teal-500/40 bg-teal-500/10 text-teal-300'
                : 'border-neutral-800 bg-neutral-900/80 text-neutral-300 hover:border-neutral-700 hover:text-white',
            ].join(' ')}
          >
            {editMode ? (
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5l3 3 7-7" /></svg>
            ) : (
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></svg>
            )}
            {editMode ? 'Done' : 'Edit layout'}
          </button>}
        </div>
      </div>

      {pickerOpen && (
        <WidgetPicker
          onAdd={handleAddWidget}
          onClose={() => setPickerOpen(false)}
          existingTypes={widgets.map((w) => w.widgetType)}
        />
      )}

      {configWidget && configWidget.widgetType === 'custom-card' ? (
        <CustomCardBuilder
          widget={configWidget}
          onApply={(config) => handleUpdateConfig(configWidget.id, config)}
          onClose={() => setConfigTarget(null)}
        />
      ) : configWidget ? (
        <WidgetConfigModal
          widget={configWidget}
          onApply={(config) => handleUpdateConfig(configWidget.id, config)}
          onClose={() => setConfigTarget(null)}
        />
      ) : null}

      {widgets.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-neutral-800 text-center">
          <p className="text-sm text-neutral-500">No widgets yet.</p>
          {readOnly ? null : editMode ? (
            <button
              onClick={() => setPickerOpen(true)}
              className="rounded-full bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-500"
            >
              Add your first widget
            </button>
          ) : (
            <button onClick={() => setEditMode(true)} className="text-sm text-teal-500 hover:underline">
              Click &quot;Edit layout&quot; to get started
            </button>
          )}
        </div>
      ) : (
        containerWidth > 0 && (
          <GridLayout
            width={containerWidth}
            layout={layoutItems}
            gridConfig={{ cols: 12, rowHeight: 80, margin: [16, 16], containerPadding: [0, 0], maxRows: Infinity }}
            dragConfig={{ enabled: editMode, handle: '.widget-drag-handle' }}
            resizeConfig={{ enabled: editMode, handles: ['se'] }}
            onLayoutChange={handleLayoutChange}
          >
            {widgets.map((widget) => {
              const badge = preview?.badges[widget.id];
              return (
              <div key={widget.id} className={badge ? `relative rounded-2xl ${BADGE_STYLE[badge].ring}` : undefined}>
                {badge && (
                  <span
                    className={`pointer-events-none absolute -top-2 left-3 z-10 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${BADGE_STYLE[badge].chip}`}
                  >
                    {BADGE_STYLE[badge].label}
                  </span>
                )}
                <WidgetRenderer
                  widget={widget}
                  filters={filters}
                  editMode={editMode}
                  layoutId={layoutId}
                  onConfigure={() => setConfigTarget(widget.id)}
                  onRemove={() => handleRemoveWidget(widget.id)}
                  interactive={!previewing && !editMode}
                  onFiltersChange={onFiltersChange}
                  onAsk={readOnly || !onAskAbout || badge === 'removed' ? undefined : () => onAskAbout(widget.id)}
                  onConfigChange={readOnly ? undefined : (config) => handleUpdateConfig(widget.id, config)}
                />
              </div>
              );
            })}
          </GridLayout>
        )
      )}
    </div>
  );
}
