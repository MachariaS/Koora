'use client';

import { useEffect, useRef, useState } from 'react';
import type { FilterField } from '@/lib/filterFields';
import { filterSelection, filterValueLabel, withFilter, type FilterValues } from '@/lib/widgets/query';

interface Props {
  /** The fields this person may filter by, besides department. */
  fields: FilterField[];
  value: FilterValues;
  onChange: (values: FilterValues) => void;
}

// The server's limits (fieldFiltersSchema).
const MAX_FILTERS = 10;
const MAX_VALUES = 50;

const PANEL =
  'absolute left-0 top-full z-30 mt-1.5 w-64 rounded-xl border border-neutral-800 bg-neutral-900 p-2 shadow-2xl shadow-black/50';
const SEARCH =
  'h-8 w-full rounded-lg border border-neutral-800 bg-neutral-950 px-2 text-xs text-neutral-200 placeholder:text-neutral-600 focus:outline-none focus:ring-1 focus:ring-teal-500';

/** The values of one field, searched on the server. Every tick applies at once. */
function ValuePicker({ field, selected, onChange }: { field: FilterField; selected: string[]; onChange: (values: string[]) => void }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ values: string[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/filters?${new URLSearchParams({ field: field.key, q: search })}`, { signal: controller.signal });
        if (!res.ok) throw new Error();
        setFound((await res.json()) as { values: string[]; more: boolean });
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, search ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [field.key, search]);

  // Chosen values stay listed even when the search or the first page leaves them out.
  const values = found ? [...(search ? [] : selected.filter((v) => !found.values.includes(v))), ...found.values] : selected;

  return (
    <div className="space-y-2">
      <p className="px-1 text-xs font-medium text-neutral-300">{field.label}</p>
      <input
        autoFocus
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search values"
        aria-label={`Search ${field.label} values`}
        className={SEARCH}
      />
      <div className="max-h-56 overflow-y-auto">
        {failed ? (
          <p role="alert" className="px-2 py-3 text-xs text-red-400">Could not load the values. Close this and try again.</p>
        ) : !found ? (
          <p className="px-2 py-3 text-xs text-neutral-500">Loading…</p>
        ) : values.length === 0 ? (
          <p className="px-2 py-3 text-xs text-neutral-500">{search ? 'No values match.' : 'No values recorded yet.'}</p>
        ) : (
          values.map((v) => {
            const on = selected.includes(v);
            return (
              <label key={v} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-neutral-300 hover:bg-neutral-800">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && selected.length >= MAX_VALUES}
                  onChange={() => onChange(on ? selected.filter((s) => s !== v) : [...selected, v])}
                  className="h-4 w-4 shrink-0 accent-teal-500"
                />
                <span className="min-w-0 truncate" title={v}>{filterValueLabel(v)}</span>
              </label>
            );
          })
        )}
        {found?.more && <p className="px-2 py-1.5 text-[11px] text-neutral-500">More values exist. Search to find them.</p>}
      </div>
    </div>
  );
}

/** Filters on any field as removable chips, with a menu to add one. */
export function FieldFilters({ fields, value, onChange }: Props) {
  // The open panel: 'add' for the list of fields, or a field's key for its values.
  const [open, setOpen] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<string>('add');
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const active = value.filters ?? [];
  const fieldFor = (key: string) => fields.find((f) => f.key === key);
  const openField = open && open !== 'add' ? fieldFor(open) : undefined;
  const q = search.trim().toLowerCase();
  const offered = fields.filter(
    (f) => !active.some((a) => a.field === f.key) && (!q || `${f.label} ${f.dataset}`.toLowerCase().includes(q)),
  );
  const datasets = [...new Set(offered.map((f) => f.dataset))];

  const picker = openField && (
    <div className={PANEL}>
      <ValuePicker
        key={openField.key}
        field={openField}
        selected={filterSelection(value, openField.key)}
        onChange={(values) => onChange(withFilter(value, openField.key, values))}
      />
    </div>
  );

  return (
    <div ref={ref} className="flex flex-wrap items-center gap-2">
      {active.map((f) => {
        const field = fieldFor(f.field);
        const label = field?.label ?? 'Unavailable filter';
        const values = f.values.length > 2 ? `${f.values.length} values` : f.values.map(filterValueLabel).join(', ');
        return (
          <div key={f.field} className="relative">
            <span className="flex h-[38px] items-center rounded-xl border border-teal-500/30 bg-teal-500/10 text-xs font-medium text-teal-200">
              <button
                type="button"
                disabled={!field}
                aria-expanded={open === f.field && anchor === f.field}
                title={field ? `${label}: ${f.values.map(filterValueLabel).join(', ')}` : 'This field is gone or not open to you, so this filter is not applied.'}
                onClick={() => {
                  setAnchor(f.field);
                  setOpen(open === f.field ? null : f.field);
                }}
                className="h-full max-w-[220px] truncate rounded-l-xl pl-3 pr-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
              >
                {field ? `${label}: ${values}` : label}
              </button>
              <button
                type="button"
                aria-label={`Remove the ${label} filter`}
                onClick={() => {
                  setOpen(null);
                  onChange(withFilter(value, f.field, []));
                }}
                className="flex h-full items-center rounded-r-xl px-2 text-teal-300/70 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
              >
                <svg className="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true"><path d="M2 2l8 8M10 2L2 10" /></svg>
              </button>
            </span>
            {anchor === f.field && open === f.field && picker}
          </div>
        );
      })}

      {fields.length > 0 && (active.length < MAX_FILTERS || anchor === 'add') && (
        <div className="relative">
          <button
            type="button"
            aria-expanded={Boolean(open) && anchor === 'add'}
            disabled={active.length >= MAX_FILTERS && !open}
            onClick={() => {
              setSearch('');
              setAnchor('add');
              setOpen(open && anchor === 'add' ? null : 'add');
            }}
            className="flex h-[38px] items-center gap-1.5 rounded-xl border border-dashed border-neutral-700 px-3 text-xs font-medium text-neutral-400 hover:border-neutral-600 hover:text-white focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:opacity-50"
          >
            <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M6 2v8M2 6h8" /></svg>
            Add filter
          </button>
          {anchor === 'add' && open === 'add' && (
            <div className={PANEL}>
              <input
                autoFocus
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search fields"
                aria-label="Search fields"
                className={SEARCH}
              />
              <div className="mt-2 max-h-64 overflow-y-auto">
                {datasets.map((dataset) => (
                  <div key={dataset} role="group" aria-label={dataset}>
                    <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{dataset}</p>
                    {offered.filter((f) => f.dataset === dataset).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setOpen(f.key)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-neutral-300 hover:bg-neutral-800 focus:outline-none focus-visible:bg-neutral-800"
                      >
                        <span className="min-w-0 truncate">{f.label}</span>
                        {f.restricted && <span className="shrink-0 text-[10px] text-amber-300">Restricted</span>}
                      </button>
                    ))}
                  </div>
                ))}
                {offered.length === 0 && <p className="px-2 py-3 text-xs text-neutral-500">No fields match.</p>}
              </div>
            </div>
          )}
          {anchor === 'add' && open !== 'add' && picker}
        </div>
      )}
    </div>
  );
}
