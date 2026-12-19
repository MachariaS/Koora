'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ShareSummary } from '@/lib/shares';
import type { FilterField } from '@/lib/filterFields';
import { describeFilters, type FilterValues } from '@/lib/widgets/query';

interface Props {
  layoutId: string;
  dashboardName: string;
  filters: FilterValues;
  filterFields: FilterField[];
  onClose: () => void;
}

const EXPIRY_OPTIONS = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
];

const STATUS_LABEL: Record<ShareSummary['status'], string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Turned off',
  locked: 'Locked after 10 wrong passwords',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Share links for one dashboard (F4.3): create a read-only link with an expiry
 * and an optional password, copy it once, and turn links off or back on.
 */
export function ShareDialog({ layoutId, dashboardName, filters, filterFields, onClose }: Props) {
  // Shared copies are read with Member access, where a restricted filter does not apply.
  const open = filterFields.filter((f) => !f.restricted);
  const labels = Object.fromEntries(open.map((f) => [f.key, f.label]));
  const unshared = (filters.filters ?? []).filter((f) => !labels[f.field]).map((f) => filterFields.find((x) => x.key === f.field)?.label ?? 'unavailable');
  const [shares, setShares] = useState<ShareSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [usePassword, setUsePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [newUrl, setNewUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/dashboard/layouts/${layoutId}/shares`);
    const json = (await res.json().catch(() => ({}))) as { shares?: ShareSummary[]; error?: string };
    if (!res.ok) {
      setError(json.error ?? 'Could not load share links.');
      setShares([]);
      return;
    }
    setShares(json.shares ?? []);
  }, [layoutId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNewUrl(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/dashboard/layouts/${layoutId}/shares`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresInDays, filters, ...(usePassword ? { password } : {}) }),
      });
      const json = (await res.json().catch(() => ({}))) as { share?: ShareSummary; url?: string; error?: string };
      if (!res.ok || !json.share || !json.url) throw new Error(json.error ?? 'Could not create the link.');
      setNewUrl(json.url);
      setShares((prev) => [json.share as ShareSummary, ...(prev ?? [])]);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the link.');
    } finally {
      setBusy(false);
    }
  }

  async function setRevoked(id: string, revoked: boolean) {
    setError(null);
    const res = await fetch(`/api/dashboard/shares/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revoked }),
    });
    const json = (await res.json().catch(() => ({}))) as { share?: ShareSummary; error?: string };
    if (!res.ok || !json.share) {
      setError(json.error ?? 'Could not change the link.');
      return;
    }
    setShares((prev) => (prev ?? []).map((s) => (s.id === id ? (json.share as ShareSummary) : s)));
  }

  async function copy() {
    if (!newUrl) return;
    try {
      await navigator.clipboard.writeText(newUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-4 py-16" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-dialog-title"
        className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="share-dialog-title" className="text-base font-semibold text-white">Share “{dashboardName}”</h2>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500">
              Anyone with the link sees this dashboard read-only, as it is saved (later changes show too), for{' '}
              {describeFilters(filters, labels)}. Restricted fields and the recent hires table are never shown.
            </p>
            {unshared.length > 0 && (
              <p className="mt-2 text-xs leading-relaxed text-amber-300">
                The shared copy will not use {unshared.length === 1 ? 'this filter' : 'these filters'}: {unshared.join(', ')}. Its numbers will cover more people than you see now.
              </p>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-neutral-500 hover:bg-neutral-800 hover:text-white">
            <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2 2l8 8M10 2L2 10" /></svg>
          </button>
        </div>

        <form onSubmit={create} className="mt-5 space-y-4 rounded-xl border border-neutral-800 bg-neutral-950/50 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="share-expiry" className="text-xs font-medium text-neutral-400">Link works for</label>
            <select
              id="share-expiry"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              className="rounded-lg border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-xs text-white"
            >
              {EXPIRY_OPTIONS.map((o) => <option key={o.days} value={o.days}>{o.label}</option>)}
            </select>
          </div>
          <div>
            <label className="flex items-center gap-2 text-xs font-medium text-neutral-400">
              <input type="checkbox" checked={usePassword} onChange={(e) => setUsePassword(e.target.checked)} />
              Ask for a password
            </label>
            {usePassword && (
              <input
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-label="Password for the link"
                className="mt-2 w-full rounded-lg border border-neutral-800 bg-neutral-900 px-3 py-2 text-sm text-white outline-none focus:border-teal-500"
              />
            )}
          </div>
          <button
            type="submit"
            disabled={busy || (usePassword && password.length < 8)}
            className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create link'}
          </button>
        </form>

        {newUrl && (
          <div className="mt-4 rounded-xl border border-teal-500/30 bg-teal-500/5 p-3">
            <p className="text-xs text-teal-300">Copy the link now: Koora does not keep it and cannot show it again.</p>
            <div className="mt-2 flex items-center gap-2">
              <input readOnly value={newUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Share link" className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 font-mono text-[11px] text-neutral-300" />
              <button onClick={() => void copy()} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 hover:border-teal-500">
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        {error && <p className="mt-3 text-xs text-red-400" role="alert">{error}</p>}

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Links to this dashboard</h3>
          {shares === null ? (
            <p className="mt-2 text-xs text-neutral-500">Loading…</p>
          ) : shares.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500">No links yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-neutral-800">
              {shares.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0 text-xs">
                    <p className="text-neutral-200">
                      {STATUS_LABEL[s.status]}
                      {s.hasPassword && <span className="ml-2 rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] text-neutral-400">Password</span>}
                    </p>
                    <p className="mt-0.5 text-neutral-500">
                      Created {formatDate(s.createdAt)}{s.createdBy ? ` by ${s.createdBy}` : ''} · {s.status === 'expired' ? 'expired' : 'until'} {formatDate(s.expiresAt)} · {s.viewCount} {s.viewCount === 1 ? 'view' : 'views'}
                    </p>
                  </div>
                  {s.status === 'active' && (
                    <button onClick={() => void setRevoked(s.id, true)} className="shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 hover:border-red-500/60 hover:text-red-300">
                      Turn off
                    </button>
                  )}
                  {(s.status === 'revoked' || s.status === 'locked') && (
                    <button onClick={() => void setRevoked(s.id, false)} className="shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-300 hover:border-teal-500 hover:text-teal-300">
                      Turn back on
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
