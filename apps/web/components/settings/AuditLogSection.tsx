'use client';

import { useCallback, useEffect, useState } from 'react';
import { useDates } from '@/components/DatePrefsProvider';

interface AuditEntry {
  id: string;
  at: string;
  actorType: 'USER' | 'AGENT' | 'SYSTEM' | 'PUBLIC' | 'SUPPORT';
  actor: string;
  action: string;
  label: string;
  category: string | null;
  target: { type: string; id: string | null; label: string | null } | null;
  details: unknown;
}

interface AuditPage {
  entries: AuditEntry[];
  nextCursor: string | null;
  categories: Record<string, string>;
}

interface Filters {
  category: string;
  from: string;
  to: string;
}

/** "renamedFrom" → "renamed from". */
function words(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function detailText(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const parts = Object.entries(details as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => {
      const value = Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
      return `${words(k)}: ${value}`;
    });
  return parts.length ? parts.join(' · ') : null;
}

/**
 * The audit log (F4.5): who viewed, exported, changed or deleted what, the
 * agent's own changes included. Owners and Admins only; entries are kept
 * for 12 months.
 */
export function AuditLogSection() {
  const dates = useDates();
  const [filters, setFilters] = useState<Filters>({ category: '', from: '', to: '' });
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [categories, setCategories] = useState<Record<string, string>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (f: Filters, cursor?: string) => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ ...f, ...(cursor ? { cursor } : {}) });
      const res = await fetch(`/api/audit?${params}`);
      const data = (await res.json().catch(() => ({}))) as Partial<AuditPage> & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not load the audit log.');
      setCategories(data.categories ?? {});
      setEntries((list) => (cursor ? [...(list ?? []), ...(data.entries ?? [])] : (data.entries ?? [])));
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the audit log.');
      if (!cursor) setEntries([]);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(filters);
  }, [filters, load]);

  const input = 'rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm text-neutral-100';

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Audit log</h2>
        <p className="text-sm text-neutral-400">
          Who viewed, exported, changed or deleted what, including changes the agent made. Only Owners and Admins see
          this. Entries are kept for 12 months.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-xs text-neutral-500">Show</span>
          <select
            className={input}
            value={filters.category}
            onChange={(e) => setFilters({ ...filters, category: e.target.value })}
          >
            <option value="">Everything</option>
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-neutral-500">From</span>
          <input
            type="date"
            className={input}
            value={filters.from}
            max={filters.to || undefined}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-xs text-neutral-500">To</span>
          <input
            type="date"
            className={input}
            value={filters.to}
            min={filters.from || undefined}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          />
        </label>
        {(filters.category || filters.from || filters.to) && (
          <button
            onClick={() => setFilters({ category: '', from: '', to: '' })}
            className="rounded-lg px-2 py-1.5 text-xs text-neutral-400 hover:text-neutral-200"
          >
            Clear filters
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {entries === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : entries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-800 p-4 text-sm text-neutral-500">
          Nothing recorded{filters.category || filters.from || filters.to ? ' for these filters' : ' yet'}.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 bg-neutral-900/60">
          {entries.map((e) => {
            const details = detailText(e.details);
            return (
              <li key={e.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:gap-4">
                <time
                  dateTime={e.at}
                  className="w-36 shrink-0 text-xs text-neutral-500"
                  title={dates.dateTime(e.at, 'long')}
                >
                  {dates.dateTime(e.at, 'medium')}
                </time>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-neutral-100 [overflow-wrap:anywhere]">
                    <span className={e.actorType === 'AGENT' ? 'text-teal-300' : e.actorType === 'SUPPORT' ? 'font-medium text-amber-300' : 'font-medium'}>{e.actor}</span>{' '}
                    <span className="text-neutral-400">·</span> {e.label}
                    {e.target?.label && <span className="text-neutral-300">: {e.target.label}</span>}
                  </p>
                  {details && <p className="truncate text-xs text-neutral-500" title={details}>{details}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor && (
        <button
          onClick={() => void load(filters, nextCursor)}
          disabled={busy}
          className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
        >
          {busy ? 'Loading…' : 'Show older'}
        </button>
      )}
    </section>
  );
}
