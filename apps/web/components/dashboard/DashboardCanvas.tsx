'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GridLayout } from 'react-grid-layout';
import type { Layout } from 'react-grid-layout';
import { WidgetRenderer } from './WidgetRenderer';
import { WidgetPicker } from './WidgetPicker';
import { WidgetConfigModal } from './WidgetConfigModal';
import { CustomCardBuilder } from './CustomCardBuilder';
import type { WidgetInstance, WidgetConfig, LayoutConfig } from '@/lib/widgets/registry';
import { WIDGET_REGISTRY, newWidgetId } from '@/lib/widgets/registry';
import type { FilterValues } from '@/components/analytics/FilterBar';

interface Props {
  widgets: WidgetInstance[];
  onWidgetsChange: (widgets: WidgetInstance[]) => void;
  layoutId: string | null;
  onLayoutIdChange: (id: string) => void;
  filters: FilterValues;
}

export function DashboardCanvas({ widgets, onWidgetsChange, layoutId, onLayoutIdChange, filters }: Props) {
  const [editMode, setEditMode] = useState(false);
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
      const updated = widgets.map((w) => {
        const item = newLayout.find((l) => l.i === w.id);
        if (!item) return w;
        return { ...w, x: item.x, y: item.y, w: item.w, h: item.h };
      });
      onWidgetsChange(updated);
    },
    [widgets, onWidgetsChange],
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
    const layoutConfig: LayoutConfig = { widgets };
    try {
      const res = await fetch('/api/dashboard/layout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layoutConfig, id: layoutId }),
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
  }, [widgets, layoutId, onLayoutIdChange]);

  // Autosave drafts shortly after any layout change (including picking a
  // starter template from the empty state), so navigating away never loses
  // in-progress edits.
  useEffect(() => {
    const timeout = setTimeout(() => { void saveLayout(); }, 1500);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgets]);

  const configWidget = configTarget ? widgets.find((w) => w.id === configTarget) : null;

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="relative" ref={containerRef}>
      {/* Toolbar */}
      <div className="mb-4 flex items-center justify-between">
        <div>
          {editMode && (
            <button
              onClick={() => setPickerOpen(true)}
              className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500"
            >
              <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M8 2v12M2 8h12" />
              </svg>
              Add widget
            </button>
          )}
        </div>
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
          {editMode && (
            <button
              onClick={saveLayout}
              disabled={saving}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm font-medium text-neutral-300 hover:border-teal-500 hover:text-teal-400 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save layout'}
            </button>
          )}
          <button
            onClick={() => { setEditMode((e) => !e); if (pickerOpen) setPickerOpen(false); }}
            className={[
              'rounded-lg px-3 py-1.5 text-sm font-medium transition',
              editMode
                ? 'bg-neutral-800 text-neutral-200 ring-1 ring-neutral-600'
                : 'border border-neutral-700 text-neutral-400 hover:text-neutral-200',
            ].join(' ')}
          >
            {editMode ? 'Done editing' : 'Edit layout'}
          </button>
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
          {editMode ? (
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
            gridConfig={{ cols: 12, rowHeight: 80, margin: [12, 12], containerPadding: [0, 0], maxRows: Infinity }}
            dragConfig={{ enabled: editMode, handle: '.widget-drag-handle' }}
            resizeConfig={{ enabled: editMode, handles: ['se'] }}
            onLayoutChange={handleLayoutChange}
          >
            {widgets.map((widget) => (
              <div key={widget.id}>
                <WidgetRenderer
                  widget={widget}
                  filters={filters}
                  editMode={editMode}
                  layoutId={layoutId}
                  onConfigure={() => setConfigTarget(widget.id)}
                  onRemove={() => handleRemoveWidget(widget.id)}
                />
              </div>
            ))}
          </GridLayout>
        )
      )}
    </div>
  );
}
