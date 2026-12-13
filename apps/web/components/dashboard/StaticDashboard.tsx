'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { WidgetRenderer } from './WidgetRenderer';
import type { WidgetInstance } from '@/lib/widgets/registry';
import { WIDGET_REGISTRY } from '@/lib/widgets/registry';
import { SHARE_HIDDEN_WIDGETS, type FilterValues } from '@/lib/widgets/query';

const ROW_HEIGHT = 80;
const GAP = 16;

interface Props {
  widgets: WidgetInstance[];
  filters: FilterValues;
  layoutId: string | null;
  /** Shared views: each widget's data comes from `${dataUrlBase}/${widgetId}`. Omit to use /api/analytics. */
  dataUrlBase?: string;
  /** Shared views leave out widgets that list people by name. */
  hideNamedPeople?: boolean;
  /** Opens the print dialog (Save as PDF) once every widget has loaded and drawn. */
  autoPrint?: boolean;
}

/**
 * A dashboard without editing: widgets in a CSS grid in the same order and
 * sizes as the canvas, each kept whole on one printed page. Used by shared
 * views and PDF export (F4.3).
 */
export function StaticDashboard({ widgets, filters, layoutId, dataUrlBase, hideNamedPeople = false, autoPrint = false }: Props) {
  const ordered = [...widgets].sort((a, b) => a.y - b.y || a.x - b.x);
  const [loaded, setLoaded] = useState(0);
  const printed = useRef(false);
  const onLoaded = useCallback(() => setLoaded((n) => n + 1), []);

  const fetching = ordered.filter((w) => !(hideNamedPeople && SHARE_HIDDEN_WIDGETS[w.widgetType])).length;

  useEffect(() => {
    if (!autoPrint || printed.current || loaded < fetching) return;
    printed.current = true;
    // Charts animate in; give them time to finish before the page is captured.
    const timer = window.setTimeout(() => window.print(), 1800);
    return () => window.clearTimeout(timer);
  }, [autoPrint, loaded, fetching]);

  if (ordered.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-2xl border border-dashed border-neutral-800 text-sm text-neutral-500">
        This dashboard has no widgets.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
      {ordered.map((widget) => {
        const style = {
          '--span': String(Math.max(1, Math.min(12, widget.w))),
          height: widget.h * ROW_HEIGHT + (widget.h - 1) * GAP,
        } as CSSProperties;
        const hidden = hideNamedPeople ? SHARE_HIDDEN_WIDGETS[widget.widgetType] : undefined;
        return (
          <div
            key={widget.id}
            style={style}
            className="break-inside-avoid md:[grid-column:span_var(--span)/span_var(--span)]"
          >
            {hidden ? (
              <div className="flex h-full flex-col justify-center rounded-2xl border border-dashed border-neutral-800 px-5 text-center">
                <p className="text-sm font-semibold text-neutral-300">{WIDGET_REGISTRY[widget.widgetType]?.name ?? 'Widget'}</p>
                <p className="mt-1 text-xs text-neutral-500">{hidden}</p>
              </div>
            ) : (
              <WidgetRenderer
                widget={widget}
                filters={filters}
                editMode={false}
                layoutId={layoutId}
                dataUrl={dataUrlBase ? `${dataUrlBase}/${encodeURIComponent(widget.id)}` : undefined}
                readOnly
                onLoaded={onLoaded}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
