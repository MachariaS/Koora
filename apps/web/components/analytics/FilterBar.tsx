'use client';

import { useState, useRef, useEffect } from 'react';
import { FieldFilters } from './FieldFilters';
import type { FilterField } from '@/lib/filterFields';
import { monthsInRange, presetToRange, type Preset, type FilterValues } from '@/lib/widgets/query';

// ── Types ─────────────────────────────────────────────────────────────────────

export type { FilterValues };

interface Props {
  departments: string[];
  /** The filters in force. Dates, departments and field filters follow it, e.g. after a click on a chart. */
  initial: FilterValues;
  /** Fields "Add filter" offers. Left out, only dates and departments can be filtered. */
  fields?: FilterField[];
  onApply: (values: FilterValues) => void;
  loading?: boolean;
}

// ── Preset helpers ────────────────────────────────────────────────────────────

const PRESETS: { label: string; value: Preset }[] = [
  { label: 'Last 30 days', value: '30d' },
  { label: 'Last 90 days', value: '90d' },
  { label: 'Last 6 months', value: '6m' },
  { label: 'Last 12 months', value: '12m' },
  { label: 'This year', value: 'ytd' },
  { label: 'Custom', value: 'custom' },
];

// ── Multi-select dropdown ─────────────────────────────────────────────────────

function DeptDropdown({
  options,
  selected,
  onChange,
}: {
  options: string[];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Escape closes the list and puts focus back on its button (K13).
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  function toggle(dept: string) {
    onChange(
      selected.includes(dept) ? selected.filter((d) => d !== dept) : [...selected, dept],
    );
  }

  const label =
    selected.length === 0
      ? 'All departments'
      : selected.length === 1
        ? selected[0]
        : `${selected.length} departments`;

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-[38px] items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-300 hover:border-neutral-700 hover:text-white focus:outline-none focus:ring-1 focus:ring-teal-500"
      >
        <svg className="h-3.5 w-3.5 text-neutral-500" viewBox="0 0 16 16" fill="none">
          <path
            d="M2 4h12M4 8h8M6 12h4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <span className="max-w-[160px] truncate">{label}</span>
        <svg
          className={`ml-1 h-3 w-3 text-neutral-400 transition-transform ${open ? 'rotate-180' : ''}`}
          viewBox="0 0 12 12"
          fill="none"
        >
          <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-20 mt-1.5 w-56 max-h-72 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-900 py-1 shadow-2xl shadow-black/50">
          <button
            type="button"
            onClick={() => onChange([])}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800"
          >
            <span
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected.length === 0 ? 'border-teal-500 bg-teal-500' : 'border-neutral-600'}`}
            >
              {selected.length === 0 && (
                <svg className="h-2.5 w-2.5 text-white" viewBox="0 0 10 10" fill="currentColor">
                  <path d="M2 5l2.5 2.5L8 3" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </span>
            All departments
          </button>
          <div className="my-1 border-t border-neutral-800" />
          {options.map((dept) => (
            <button
              key={dept}
              type="button"
              onClick={() => toggle(dept)}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800"
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected.includes(dept) ? 'border-teal-500 bg-teal-500' : 'border-neutral-600'}`}
              >
                {selected.includes(dept) && (
                  <svg className="h-2.5 w-2.5 text-white" viewBox="0 0 10 10" fill="currentColor">
                    <path d="M2 5l2.5 2.5L8 3" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
              {dept}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── FilterBar ─────────────────────────────────────────────────────────────────

export function FilterBar({ departments, initial, fields = [], onApply, loading = false }: Props) {
  const [preset, setPreset] = useState<Preset>(initial.preset);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);

  // Only the dates have a draft: half a custom range cannot apply yet.
  useEffect(() => {
    setPreset(initial.preset);
    setFrom(initial.from);
    setTo(initial.to);
  }, [initial.preset, initial.from, initial.to]);

  // Presets apply immediately; only a custom range waits for
  // an explicit Apply, since it takes two inputs.
  function apply(next: { preset?: Preset }) {
    const p = next.preset ?? preset;
    if (p === 'custom' && reversed) return;
    const range = p === 'custom'
      ? { from, to, months: monthsInRange(from, to) }
      : presetToRange(p);
    onApply({ ...initial, preset: p, from: range.from, to: range.to, months: range.months });
  }

  function handlePresetChange(p: Preset) {
    setPreset(p);
    if (p !== 'custom') {
      const range = presetToRange(p);
      setFrom(range.from);
      setTo(range.to);
      apply({ preset: p });
    }
  }

  // A typed date ignores min and max, so check the order before Apply (K9).
  const reversed = Boolean(from && to && from > to);

  const inputClass =
    'h-8 rounded-lg border border-neutral-800 bg-neutral-900 px-2 text-xs text-neutral-200 [color-scheme:dark] focus:outline-none focus:ring-1 focus:ring-teal-500';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Preset segmented control */}
      <div role="group" aria-label="Date range" className="inline-flex flex-wrap rounded-xl border border-neutral-800 bg-neutral-900/80 p-1">
        {PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            aria-pressed={preset === p.value}
            onClick={() => handlePresetChange(p.value)}
            className={[
              'rounded-lg px-3 py-1.5 text-xs font-medium transition',
              preset === p.value
                ? 'bg-neutral-800 text-white shadow-sm ring-1 ring-neutral-700'
                : 'text-neutral-400 hover:text-neutral-200',
            ].join(' ')}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Custom date inputs */}
      {preset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className={inputClass} aria-label="From date" />
          <span className="text-xs text-neutral-600">to</span>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className={inputClass} aria-label="To date" />
          <button
            type="button"
            onClick={() => apply({})}
            disabled={loading || !from || !to || reversed}
            className="h-8 rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50"
          >
            {loading ? 'Loading…' : 'Apply'}
          </button>
          {reversed && (
            <span role="alert" className="text-xs text-amber-400">
              The start date must be before the end date.
            </span>
          )}
        </div>
      )}

      {/* Department filter */}
      <DeptDropdown options={departments} selected={initial.departments} onChange={(d) => onApply({ ...initial, departments: d })} />

      {(fields.length > 0 || Boolean(initial.filters?.length)) && <FieldFilters fields={fields} value={initial} onChange={onApply} />}

      {initial.departments.length + (initial.filters?.length ?? 0) > 0 && (
        <button
          type="button"
          onClick={() => onApply({ ...initial, departments: [], filters: undefined })}
          className="rounded-lg px-2 py-1.5 text-xs font-medium text-neutral-500 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
