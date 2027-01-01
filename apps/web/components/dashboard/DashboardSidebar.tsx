'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { filtersToQuery } from '@/lib/widgets/query';
import { DASHBOARD_TEMPLATES, JOURNEY_TEMPLATE } from '@/lib/widgets/templates';
import type { FilterValues } from '@/components/analytics/FilterBar';
import { LeftOutList, type LeftOutCard } from '@/components/cards/LeftOutList';

export interface SidebarLayout {
  id: string;
  name: string;
  isDefault: boolean;
  updatedAt: string;
}

interface Props {
  layouts: SidebarLayout[];
  currentLayoutId: string | null;
  filters: FilterValues;
  /** A Viewer (O3) opens dashboards but cannot create, rename or delete them. */
  readOnly?: boolean;
}

export function DashboardSidebar({ layouts, currentLayoutId, filters, readOnly = false }: Props) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [template, setTemplate] = useState<string>('blank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What a dashboard just made had to leave out, and why. */
  const [leftOut, setLeftOut] = useState<LeftOutCard[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  function hrefFor(layoutId: string | null): string {
    const params = filtersToQuery(filters);
    if (layoutId) params.set('layout', layoutId);
    return `/dashboard?${params.toString()}`;
  }

  async function handleCreate() {
    if (!newName.trim() || busy) return;
    setBusy(true);
    setError(null);
    setLeftOut([]);
    try {
      const from = template === JOURNEY_TEMPLATE ? { template } : { layoutConfig: DASHBOARD_TEMPLATES[template]!.build() };
      const res = await fetch('/api/dashboard/layouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.trim(), ...from }),
      });
      const data = (await res.json().catch(() => ({}))) as { layout?: { id: string }; leftOut?: LeftOutCard[]; error?: string };
      if (!res.ok || !data.layout) {
        setError(data.error ?? 'The dashboard could not be made. Try again.');
        return;
      }
      setCreating(false);
      setNewName('');
      setLeftOut(data.leftOut ?? []);
      router.push(hrefFor(data.layout.id));
    } catch {
      setError('Koora could not be reached. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRename(id: string) {
    if (!renameValue.trim()) { setRenamingId(null); return; }
    await fetch(`/api/dashboard/layouts/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: renameValue.trim() }),
    });
    setRenamingId(null);
    router.refresh();
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this dashboard? This cannot be undone.')) return;
    await fetch(`/api/dashboard/layouts/${id}`, { method: 'DELETE' });
    const remaining = layouts.filter((l) => l.id !== id);
    if (currentLayoutId === id) {
      router.push(remaining.length > 0 ? hrefFor(remaining[0].id) : '/dashboard');
    } else {
      router.refresh();
    }
  }

  return (
    <aside className="w-full shrink-0 space-y-3 lg:sticky lg:top-24 lg:w-52 lg:self-start">
      <p className="px-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-neutral-500">Dashboards</p>

      <nav className="space-y-1">
        {layouts.map((l) => {
          const active = l.id === currentLayoutId;
          return (
            <div
              key={l.id}
              className={`group relative flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition ${
                active
                  ? 'bg-neutral-900 font-medium text-white ring-1 ring-neutral-800'
                  : 'text-neutral-400 hover:bg-neutral-900/60 hover:text-neutral-200'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${active ? 'bg-teal-400 shadow-[0_0_8px_rgba(45,212,191,0.8)]' : 'bg-neutral-700'}`}
              />
              {renamingId === l.id ? (
                <input
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={() => void handleRename(l.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleRename(l.id);
                    if (e.key === 'Escape') setRenamingId(null);
                  }}
                  className="min-w-0 flex-1 rounded border border-neutral-700 bg-neutral-800 px-1.5 py-0.5 text-sm text-white focus:border-teal-500 focus:outline-none"
                />
              ) : (
                <Link href={hrefFor(l.id)} className="min-w-0 flex-1 truncate">
                  {l.name}
                </Link>
              )}

              {!readOnly && renamingId !== l.id && (
                <div className="hidden items-center gap-1 group-hover:flex">
                  <button
                    onClick={() => { setRenamingId(l.id); setRenameValue(l.name); }}
                    className="rounded p-1 text-neutral-500 hover:text-neutral-200"
                    title="Rename"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11.5 2.5l2 2L5 13l-2.5.5.5-2.5z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => void handleDelete(l.id)}
                    className="rounded p-1 text-neutral-500 hover:text-red-400"
                    title="Delete"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 4h10M6 4V2.5h4V4M4 4l.5 9.5h7L12 4" />
                    </svg>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {readOnly ? null : creating ? (
        <div className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3">
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Dashboard name"
            className="w-full rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none"
          />
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as keyof typeof DASHBOARD_TEMPLATES)}
            className="w-full rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-sm text-white focus:border-teal-500 focus:outline-none"
          >
            {Object.entries(DASHBOARD_TEMPLATES).map(([key, t]) => (
              <option key={key} value={key}>{t.label}</option>
            ))}
            <option value={JOURNEY_TEMPLATE}>From hire to performance</option>
          </select>
          {template === JOURNEY_TEMPLATE && (
            <p className="text-xs text-neutral-500">Hiring, retention, ratings and leave on one page, using whichever of these you have imported.</p>
          )}
          {error && (
            <p role="alert" className="text-xs text-red-300">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              onClick={() => { setCreating(false); setError(null); }}
              className="flex-1 rounded border border-neutral-700 py-1 text-xs text-neutral-400 hover:text-neutral-200"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleCreate()}
              disabled={!newName.trim() || busy}
              className="flex-1 rounded bg-teal-600 py-1 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
            >
              {busy ? 'Creating…' : 'Create'}
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setCreating(true)}
          className="flex w-full items-center gap-2 rounded-lg border border-dashed border-neutral-800 px-2.5 py-2 text-sm text-neutral-500 transition hover:border-teal-500/40 hover:text-teal-400"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M8 2v12M2 8h12" />
          </svg>
          New dashboard
        </button>
      )}

      {leftOut.length > 0 && (
        <div role="status" className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3 text-xs text-neutral-400">
          <p className="font-medium text-neutral-200">Left out for now</p>
          <LeftOutList cards={leftOut} />
          <button onClick={() => setLeftOut([])} className="text-teal-400 hover:text-teal-300">
            Got it
          </button>
        </div>
      )}
    </aside>
  );
}
