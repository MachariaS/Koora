'use client';

import { useEffect, useRef } from 'react';
import { WIDGETS_BY_CATEGORY, WIDGET_REGISTRY } from '@/lib/widgets/registry';
import type { WidgetCategory } from '@/lib/widgets/registry';

// ── SVG thumbnails (simplified sketches) ─────────────────────────────────────

const THUMBNAIL: Record<string, React.ReactNode> = {
  KPI: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="4" y="4" width="72" height="32" rx="6" fill="#1a2e2a" />
      <text x="8" y="18" fontSize="6" fill="#64748b">Metric</text>
      <text x="8" y="30" fontSize="14" fill="#14b8a6" fontWeight="bold">142</text>
    </svg>
  ),
  LINE: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="0" y="0" width="80" height="40" rx="4" fill="#0f172a" />
      <polyline points="4,34 18,28 32,20 46,24 60,12 76,16" fill="none" stroke="#14b8a6" strokeWidth="2" />
    </svg>
  ),
  BAR: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="0" y="0" width="80" height="40" rx="4" fill="#0f172a" />
      {[4, 16, 28, 40, 52, 64].map((x, i) => (
        <rect key={i} x={x} y={38 - (i % 3 + 1) * 10} width="10" height={(i % 3 + 1) * 10} rx="2" fill="#14b8a6" opacity={0.5 + i * 0.08} />
      ))}
    </svg>
  ),
  HBAR: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="0" y="0" width="80" height="40" rx="4" fill="#0f172a" />
      {[0, 10, 20, 30].map((y, i) => (
        <rect key={i} x="4" y={y + 4} width={(4 - i) * 14} height="6" rx="2" fill="#14b8a6" opacity={0.4 + i * 0.15} />
      ))}
    </svg>
  ),
  DONUT: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="0" y="0" width="80" height="40" rx="4" fill="#0f172a" />
      <circle cx="20" cy="20" r="14" fill="none" stroke="#1e293b" strokeWidth="8" />
      <circle cx="20" cy="20" r="14" fill="none" stroke="#14b8a6" strokeWidth="8" strokeDasharray="52 88" strokeLinecap="round" transform="rotate(-90 20 20)" />
      <circle cx="20" cy="20" r="14" fill="none" stroke="#38bdf8" strokeWidth="8" strokeDasharray="22 88" strokeDashoffset="-52" strokeLinecap="round" transform="rotate(-90 20 20)" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x="46" y={8 + i * 10} width={28 - i * 6} height="5" rx="1.5" fill="#334155" />
      ))}
    </svg>
  ),
  TABLE: (
    <svg viewBox="0 0 80 40" className="w-full">
      <rect x="0" y="0" width="80" height="40" rx="4" fill="#0f172a" />
      <line x1="4" y1="12" x2="76" y2="12" stroke="#1e293b" strokeWidth="1" />
      {[18, 26, 34].map((y) => (
        <g key={y}>
          <rect x="4" y={y - 4} width="30" height="4" rx="1" fill="#334155" />
          <rect x="38" y={y - 4} width="20" height="4" rx="1" fill="#1e293b" />
        </g>
      ))}
    </svg>
  ),
};

function getThumbnail(widgetType: string): React.ReactNode {
  if (widgetType.startsWith('kpi-')) return THUMBNAIL.KPI;
  if (widgetType === 'chart-headcount-trend') return THUMBNAIL.LINE;
  if (widgetType === 'chart-hires-vs-attrition' || widgetType === 'chart-headcount-bridge' || widgetType === 'chart-hires-attrition-rate') return THUMBNAIL.BAR;
  if (widgetType === 'chart-retention-cohorts') return THUMBNAIL.TABLE;
  if (widgetType === 'chart-department-breakdown' || widgetType === 'chart-location-breakdown' || widgetType === 'chart-pipeline-funnel') return THUMBNAIL.HBAR;
  if (widgetType === 'chart-workforce-mix') return THUMBNAIL.DONUT;
  if (widgetType.startsWith('table-')) return THUMBNAIL.TABLE;
  return THUMBNAIL.BAR;
}

const CATEGORY_LABEL: Record<WidgetCategory, string> = {
  KPI: 'KPI Cards',
  CHART: 'Charts',
  TABLE: 'Tables',
};

// ── Component ─────────────────────────────────────────────────────────────────

interface Props {
  onAdd: (widgetType: string) => void;
  onClose: () => void;
  existingTypes: string[];
}

export function WidgetPicker({ onAdd, onClose, existingTypes }: Props) {
  // Focus starts inside the panel, on its close button (K18).
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus(), []);
  // Close on Escape
  useEffect(() => {
    function handler(e: KeyboardEvent) { if (e.key === 'Escape') onClose(); }
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const categories: WidgetCategory[] = ['KPI', 'CHART', 'TABLE'];

  return (
    <>
      {/* Overlay */}
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />

      {/* Panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="widget-picker-title"
        className="fixed right-0 top-0 z-50 flex h-full w-80 max-w-full flex-col bg-neutral-950 shadow-2xl ring-1 ring-neutral-800"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-800 px-5 py-4">
          <h2 id="widget-picker-title" className="text-sm font-semibold text-white">Add widget</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded text-neutral-400 hover:text-neutral-200 focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
          >
            <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        {/* Widget list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {categories.map((cat) => {
            const defs = WIDGETS_BY_CATEGORY[cat];
            if (!defs.length) return null;
            return (
              <section key={cat}>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-widest text-neutral-500">
                  {CATEGORY_LABEL[cat]}
                </h3>
                <div className="space-y-2">
                  {defs.map((def) => {
                    const alreadyAdded = existingTypes.includes(def.id);
                    return (
                      <div
                        key={def.id}
                        className="rounded-xl border border-neutral-800 bg-neutral-900 p-3"
                      >
                        {/* Thumbnail */}
                        <div className="mb-2 overflow-hidden rounded-lg bg-neutral-950">
                          {getThumbnail(def.id)}
                        </div>
                        <p className="text-sm font-medium text-white">{def.name}</p>
                        <p className="mt-0.5 text-xs text-neutral-500">{def.description}</p>
                        <button
                          onClick={() => onAdd(def.id)}
                          disabled={false} // allow duplicates
                          className={[
                            'mt-2 w-full rounded-lg py-1.5 text-xs font-semibold transition',
                            alreadyAdded
                              ? 'border border-neutral-700 text-neutral-500 hover:border-teal-500/50 hover:text-teal-400'
                              : 'bg-teal-600/20 text-teal-400 ring-1 ring-teal-500/30 hover:bg-teal-600/30',
                          ].join(' ')}
                        >
                          {alreadyAdded ? 'Add another' : 'Add to dashboard'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
