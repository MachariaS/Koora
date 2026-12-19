'use client';

import { useState, type ReactNode } from 'react';
import type { MetricField } from '@koora/analytics';

const TYPE_MARKS: Record<MetricField['type'], { mark: string; name: string }> = {
  number: { mark: '123', name: 'Number' },
  string: { mark: 'Abc', name: 'Text' },
  enum: { mark: 'List', name: 'List' },
  date: { mark: 'Date', name: 'Date' },
};

interface FieldListProps {
  datasets: Array<{ value: string; label: string }>;
  dataset: string | undefined;
  onDatasetChange: (dataset: string) => void;
  fields: Array<[string, MetricField]>;
  /** Where each field in use is, e.g. "Value". */
  usedIn: Record<string, string[]>;
  onPick: (key: string) => void;
  onDrag: (key: string | null) => void;
  /** Opens the calculated field editor; only given to those who can save one. */
  onNew?: () => void;
  /** What the last click did, read out to screen readers too. */
  message: string;
}

/** The dataset's fields, to drag onto a zone or click to add (D2.1). */
export function FieldList({ datasets, dataset, onDatasetChange, fields, usedIn, onPick, onDrag, onNew, message }: FieldListProps) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const shown = fields.filter(([, f]) => f.label.toLowerCase().includes(query));
  const linked = new Map<string, typeof fields>();
  for (const entry of shown) {
    const from = entry[1].related?.dataset;
    if (from) linked.set(from, [...(linked.get(from) ?? []), entry]);
  }
  const row = ([key, f]: [string, MetricField]) => (
    <li key={key}>
      <button
        type="button"
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', f.label);
          e.dataTransfer.effectAllowed = 'copy';
          onDrag(key);
        }}
        onDragEnd={() => onDrag(null)}
        onClick={() => onPick(key)}
        title={`${f.label}: drag to a box, or click to add`}
        className="flex w-full cursor-grab items-center gap-2 rounded px-1.5 py-1 text-left text-xs text-neutral-200 hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 active:cursor-grabbing"
      >
        <span className="w-7 shrink-0 text-[10px] text-neutral-500" title={TYPE_MARKS[f.type].name}>{TYPE_MARKS[f.type].mark}</span>
        <span className="min-w-0 flex-1 truncate">{f.related?.name ?? f.label}</span>
        {f.calc && <span className="shrink-0 text-[10px] italic text-neutral-500" title="Calculated field">fx</span>}
        {usedIn[key] && <span className="shrink-0 text-[10px] text-teal-400">{usedIn[key].join(', ')}</span>}
      </button>
    </li>
  );
  return (
    <div className="flex flex-col rounded-lg border border-neutral-800 p-3 md:sticky md:top-0 md:max-h-[calc(85vh-3rem)] md:self-start">
      <label className="block space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">Dataset</span>
        <select
          value={dataset ?? ''}
          onChange={(e) => onDatasetChange(e.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-800 px-2 py-1.5 text-sm text-white focus:border-teal-500 focus:outline-none"
        >
          {datasets.map((d) => (
            <option key={d.value} value={d.value}>{d.label}</option>
          ))}
        </select>
      </label>
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search fields"
        aria-label="Search fields"
        className="mt-2 w-full rounded-lg border border-neutral-700 bg-neutral-800 px-2 py-1.5 text-sm text-white placeholder:text-neutral-500 focus:border-teal-500 focus:outline-none"
      />
      <ul aria-label="Fields" className="mt-2 max-h-40 min-h-0 flex-1 space-y-0.5 overflow-y-auto md:max-h-none">
        {shown.filter(([, f]) => !f.related).map(row)}
        {[...linked].map(([from, entries]) => (
          <li key={from}>
            {/* Opened by a search, or when one of its fields is in use. */}
            <details open={Boolean(query) || entries.some(([key]) => usedIn[key]) || undefined} className="mt-1 border-t border-neutral-800 pt-1">
              <summary className="cursor-pointer rounded px-1.5 py-1 text-xs text-neutral-400 hover:text-neutral-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60">
                {from} <span className="text-[10px] text-neutral-500">linked</span>
              </summary>
              <ul aria-label={`Fields from ${from}`} className="space-y-0.5">{entries.map(row)}</ul>
            </details>
          </li>
        ))}
        {shown.length === 0 && <li className="px-1.5 py-1 text-xs text-neutral-500">No field matches.</li>}
      </ul>
      {onNew && (
        <button type="button" onClick={onNew} className="mt-2 rounded-lg border border-neutral-700 px-2 py-1.5 text-xs text-neutral-200 hover:border-neutral-500">
          New calculated field
        </button>
      )}
      <p role="status" className="mt-2 border-t border-neutral-800 pt-2 text-xs text-neutral-500">
        {message || 'Drag a field to a box, or click to add it.'}
      </p>
    </div>
  );
}

interface DropZoneProps {
  label: string;
  hint?: string;
  /** The field being dragged, if any, and why it cannot go here. */
  dragging: boolean;
  problem?: string;
  onDrop: () => void;
  /** The chosen chart does not use this zone. */
  muted?: boolean;
  children: ReactNode;
}

/** One role a field can play. Its own controls work without dragging. */
export function DropZone({ label, hint, dragging, problem, onDrop, muted, children }: DropZoneProps) {
  const [over, setOver] = useState(false);
  const accepts = dragging && !problem;
  return (
    <div
      role="group"
      aria-label={label}
      onDragOver={(e) => {
        if (!accepts) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (accepts) onDrop();
      }}
      className={[
        'space-y-2 rounded-lg border p-3 transition',
        accepts ? (over ? 'border-teal-400 bg-teal-500/10' : 'border-dashed border-teal-600') : 'border-neutral-800',
        (dragging && problem) || (muted && !dragging) ? 'opacity-50' : '',
      ].join(' ')}
    >
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
        <span className="font-medium text-neutral-300">{label}</span>
        <span className="text-neutral-500">{dragging ? (problem ?? 'Drop here') : hint}</span>
      </p>
      {children}
    </div>
  );
}
