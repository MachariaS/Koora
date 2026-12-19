'use client';

import { useState } from 'react';
import { WIDGET_REGISTRY } from '@/lib/widgets/registry';
import { takesTarget, usualDirection } from '@koora/agent/target';
import { TargetField, draftTarget, targetDraft } from './TargetField';
import type { WidgetInstance, WidgetConfig } from '@/lib/widgets/registry';

const TARGET_UNITS: Record<string, string> = { 'kpi-attrition': '%', 'kpi-time-to-fill': 'days', 'kpi-offer-acceptance': '%' };

interface Props {
  widget: WidgetInstance;
  onApply: (config: WidgetConfig) => void;
  onClose: () => void;
}

export function WidgetConfigModal({ widget, onApply, onClose }: Props) {
  const def = WIDGET_REGISTRY[widget.widgetType];
  const [config, setConfig] = useState<WidgetConfig>({ ...widget.config });

  const hasTarget = takesTarget(widget.widgetType);
  const [target, setTarget] = useState(() => targetDraft(widget.config.target, usualDirection(widget.widgetType)));

  const schemaEntries = def ? Object.entries(def.configSchema) : [];

  function setField(key: string, value: string | boolean) {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
        <div
          className="w-full max-w-sm rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Configure — {def?.name ?? widget.widgetType}
            </h2>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-200">
              <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M2 2l8 8M10 2L2 10" />
              </svg>
            </button>
          </div>

          {/* Fields */}
          {hasTarget && <TargetField value={target} onChange={setTarget} unit={TARGET_UNITS[widget.widgetType]} hint="Leave empty for no target." />}
          {hasTarget && schemaEntries.length > 0 && <div className="h-4" />}
          {schemaEntries.length === 0 ? (
            !hasTarget && (
            <p className="text-sm text-neutral-500">This widget has no configurable options.</p>
            )
          ) : (
            <div className="space-y-4">
              {schemaEntries.map(([key, field]) => (
                <label key={key} className="block space-y-1.5">
                  <span className="text-xs font-medium text-neutral-400">{field.label}</span>
                  {field.type === 'select' && (
                    <select
                      value={(config[key as keyof WidgetConfig] as string | undefined) ?? field.defaultValue as string ?? ''}
                      onChange={(e) => setField(key, e.target.value)}
                      className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none"
                    >
                      {(field.options ?? []).map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  )}
                  {field.type === 'toggle' && (
                    <button
                      type="button"
                      onClick={() => setField(key, !Boolean(config[key as keyof WidgetConfig]))}
                      className={[
                        'relative h-6 w-11 rounded-full transition',
                        Boolean(config[key as keyof WidgetConfig]) ? 'bg-teal-600' : 'bg-neutral-700',
                      ].join(' ')}
                    >
                      <span
                        className={[
                          'absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform',
                          Boolean(config[key as keyof WidgetConfig]) ? 'translate-x-5' : 'translate-x-0.5',
                        ].join(' ')}
                      />
                    </button>
                  )}
                </label>
              ))}
            </div>
          )}

          {/* Actions */}
          <div className="mt-6 flex gap-2">
            <button
              onClick={onClose}
              className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200"
            >
              Cancel
            </button>
            <button
              onClick={() => onApply(hasTarget ? { ...config, target: draftTarget(target) } : config)}
              className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
