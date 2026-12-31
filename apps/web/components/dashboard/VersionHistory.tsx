'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { summariseItems } from '@koora/agent/layout';
import { listChanges, type VersionView } from './agentApi';

interface Props {
  open: boolean;
  onClose: () => void;
  layoutId: string | null;
  /** Bumped by the shell after apply or undo, to reload the list. */
  refreshKey: number;
  onUndo: (version: VersionView) => Promise<void>;
  /** Opens a version's pending changes in the preview. */
  onReview: (version: VersionView) => void;
}

const STATUS_LABEL: Record<string, string> = {
  PROPOSED: 'Waiting for review',
  APPLIED: 'Applied',
  PARTIAL: 'Partly applied',
  UNDONE: 'Undone',
  REJECTED: 'Rejected',
};

/** Agent changes to this dashboard, newest first, each with one-click undo. */
export function VersionHistory({ open, onClose, layoutId, refreshKey, onUndo, onReview }: Props) {
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !layoutId) return;
    let cancelled = false;
    setVersions(null);
    void listChanges(layoutId).then((v) => !cancelled && setVersions(v));
    return () => {
      cancelled = true;
    };
  }, [open, layoutId, refreshKey]);

  if (!open) return null;

  async function undo(v: VersionView) {
    setBusyId(v.id);
    setError(null);
    try {
      await onUndo(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Undo failed.');
    } finally {
      setBusyId(null);
    }
  }

  // On document.body: inside a dashboard card, the grid's transform makes "fixed" mean fixed to the card (K8).
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside className="fixed right-0 top-0 z-50 flex h-full w-96 flex-col bg-neutral-950 shadow-2xl ring-1 ring-neutral-800">
        <div className="flex items-center justify-between border-b border-neutral-800 px-5 py-4">
          <div>
            <p className="text-sm font-semibold text-white">Change history</p>
            <p className="text-xs text-neutral-500">Changes the agent made to this dashboard</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-neutral-400 hover:text-neutral-200">
            <svg
              className="h-4 w-4"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {!layoutId && <p className="text-sm text-neutral-500">Save this dashboard to keep a history.</p>}
          {layoutId && versions === null && <p className="text-sm text-neutral-500">Loading…</p>}
          {versions?.length === 0 && <p className="text-sm text-neutral-500">No agent changes yet.</p>}
          {error && <p className="text-xs text-red-400">{error}</p>}
          {versions?.map((v) => {
            const applied = v.items.filter((i) => v.appliedItemIds.includes(i.id));
            const canUndo = (v.status === 'APPLIED' || v.status === 'PARTIAL') && applied.length > 0;
            return (
              <div key={v.id} className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-teal-400">
                    {v.taskId ? 'Scheduled task' : v.authorType === 'AGENT' ? 'Agent' : 'You'} ·{' '}
                    {STATUS_LABEL[v.status] ?? v.status}
                  </span>
                  <span className="text-[10px] text-neutral-500">
                    {new Date(v.appliedAt ?? v.createdAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-neutral-200">“{v.prompt}”</p>
                <p className="mt-1 text-xs text-neutral-500">{summariseItems(applied.length ? applied : v.items)}</p>
                <div className="mt-2 flex gap-2">
                  {v.pendingItemIds.length > 0 && (
                    <button
                      onClick={() => onReview(v)}
                      className="rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-500"
                    >
                      Review {v.pendingItemIds.length}
                    </button>
                  )}
                  {canUndo && (
                    <button
                      onClick={() => void undo(v)}
                      disabled={busyId !== null}
                      className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs font-medium text-neutral-200 hover:border-neutral-600 hover:text-white disabled:opacity-50"
                    >
                      {busyId === v.id ? 'Undoing…' : 'Undo'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </>,
    document.body,
  );
}
