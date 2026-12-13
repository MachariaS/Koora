'use client';

import { useEffect, useState } from 'react';

export interface CopyTarget {
  id: string;
  name: string;
}

interface Props {
  layoutId: string;
  dashboardName: string;
  targets: CopyTarget[];
  onClose: () => void;
}

interface CopyResult {
  copies: Array<{ layoutId: string; organisationId: string; organisationName?: string }>;
  organisationSpecific: string[];
}

/**
 * Copies a dashboard to other organisations the person manages (F4.2), as a
 * template: each gets it as its default dashboard. Undo deletes the copies.
 */
export function CopyDashboardDialog({ layoutId, dashboardName, targets, onClose }: Props) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CopyResult | null>(null);
  const [undone, setUndone] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function copy() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/layouts/${layoutId}/copy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organisationIds: [...selected] }),
      });
      const json = (await res.json().catch(() => ({}))) as CopyResult & { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not copy the dashboard.');
      setResult(json);
      setUndone(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not copy the dashboard.');
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!result) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/layouts/${layoutId}/copy`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layoutIds: result.copies.map((c) => c.layoutId) }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not undo the copy.');
      setUndone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not undo the copy.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="copy-dialog-title"
        className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="copy-dialog-title" className="text-base font-semibold text-white">Copy “{dashboardName}” to…</h2>
            <p className="mt-1 text-xs leading-relaxed text-neutral-500">
              Each organisation gets this layout as its default dashboard, showing its own data. Nothing from this
              organisation&rsquo;s data is copied.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-neutral-500 hover:bg-neutral-800 hover:text-white">
            <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M2 2l8 8M10 2L2 10" /></svg>
          </button>
        </div>

        {result && !undone ? (
          <div className="mt-5 space-y-3 rounded-xl border border-teal-500/30 bg-teal-500/5 p-4 text-xs">
            <p className="text-teal-300">
              Copied to {result.copies.map((c) => c.organisationName ?? 'an organisation').join(', ')}.
            </p>
            {result.organisationSpecific.length > 0 && (
              <p className="text-amber-300">
                These cards use this organisation&rsquo;s own fields and show an error where the same fields don&rsquo;t exist:{' '}
                {result.organisationSpecific.join(', ')}.
              </p>
            )}
            <button
              onClick={() => void undo()}
              disabled={busy}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 font-medium text-neutral-200 hover:border-teal-500 disabled:opacity-50"
            >
              Undo
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {undone && <p className="text-xs text-neutral-400">Copy undone: the copies were deleted.</p>}
            <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-950/50 p-2">
              {targets.map((t) => (
                <li key={t.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-neutral-200 hover:bg-neutral-800/60">
                    <input type="checkbox" checked={selected.has(t.id)} onChange={() => toggle(t.id)} />
                    {t.name}
                  </label>
                </li>
              ))}
            </ul>
            <button
              onClick={() => void copy()}
              disabled={busy || selected.size === 0}
              className="rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50"
            >
              {busy ? 'Copying…' : `Copy to ${selected.size || ''} organisation${selected.size === 1 ? '' : 's'}`.replace('  ', ' ')}
            </button>
          </div>
        )}

        {error && <p className="mt-3 text-xs text-red-400" role="alert">{error}</p>}
      </div>
    </div>
  );
}
