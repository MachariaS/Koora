'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FailedImportActions } from './FailedImportActions';
import { ReadyCards } from '@/components/cards/ReadyCards';
import { describeCleanup, type CleanupSummary } from '@koora/db/src/cleanup';
import { useDates } from '@/components/DatePrefsProvider';

interface ImportRunSnapshot {
  status: string;
  rowsTotal: number | null;
  rowsProcessed: number | null;
  rowsFailed: number | null;
  errorLog: unknown;
  completedAt: string | null;
  /** What the clean-up rules did, for a dataset import (D3.4). */
  cleanup?: Partial<CleanupSummary> | null;
  linkProblems?: string[];
  /** Why a failed import cannot be started again; null when it can. */
  restartProblem?: string | null;
}

interface Props {
  importRunId: string;
  isManager: boolean;
  /** The dataset its rows went into, when they are not people or hiring. */
  datasetId: string | null;
  initial: ImportRunSnapshot;
}

const POLLING_STATUSES = new Set(['QUEUED', 'PROCESSING', 'MAPPED_PENDING']);

const STATUS_LABEL: Record<string, string> = {
  QUEUED: 'Queued',
  PROCESSING: 'Processing',
  MAPPED_PENDING: 'Awaiting mapping confirmation',
  COMPLETE: 'Complete',
  FAILED: 'Failed',
};

function StatusBadge({ status }: { status: string }) {
  const base = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium';
  if (status === 'COMPLETE')
    return <span className={`${base} bg-emerald-500/15 text-emerald-400`}>✓ Complete</span>;
  if (status === 'FAILED')
    return <span className={`${base} bg-red-500/15 text-red-300`}>✗ Failed</span>;
  if (status === 'MAPPED_PENDING')
    return <span className={`${base} bg-amber-500/15 text-amber-400`}>Awaiting confirmation</span>;
  return (
    <span className={`${base} bg-neutral-800 text-neutral-400`}>
      <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
      </svg>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function ImportStatusClient({ importRunId, isManager, datasetId, initial }: Props) {
  const dates = useDates();
  const [data, setData] = useState<ImportRunSnapshot>(initial);

  useEffect(() => {
    if (!POLLING_STATUSES.has(data.status)) return;

    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/imports/${importRunId}/status`);
        if (!res.ok) return;
        const json = (await res.json()) as ImportRunSnapshot;
        setData(json);
        if (!POLLING_STATUSES.has(json.status)) clearInterval(interval);
      } catch {
        // network blip — keep polling
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [data.status, importRunId]);

  const total = data.rowsTotal ?? 0;
  const processed = data.rowsProcessed ?? 0;
  const failed = data.rowsFailed ?? 0;
  const leftOut = (data.cleanup?.totals ?? 0) + (data.cleanup?.duplicates ?? 0);
  const done = processed + failed + leftOut;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const notes = describeCleanup(data.cleanup);
  const linkProblems = data.linkProblems ?? [];

  const errors = Array.isArray(data.errorLog)
    ? // A job that failed as a whole logs plain messages instead of rows.
      (data.errorLog as (string | { row: number; error: string })[]).map((e) =>
        typeof e === 'string' ? { row: 0, error: e } : e,
      )
    : [];
  const wholeFile = errors.length > 0 && errors.every((e) => !e.row);

  return (
    <div className="space-y-6">
      {/* Status card */}
      <div className="rounded-3xl bg-neutral-900 p-8 shadow-sm ring-1 ring-neutral-800">
        <div className="flex items-center justify-between">
          <StatusBadge status={data.status} />
          {data.completedAt && (
            <span className="text-xs text-neutral-500">
              Completed {dates.dateTime(data.completedAt, 'medium')}
            </span>
          )}
        </div>

        {/* Progress bar — visible during processing */}
        {(data.status === 'PROCESSING' || data.status === 'COMPLETE') && total > 0 && (
          <div className="mt-6 space-y-2">
            <div className="flex justify-between text-sm text-neutral-400">
              <span>{done.toLocaleString()} rows processed</span>
              <span>{pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-800">
              <div
                className="h-full rounded-full bg-teal-500 transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-xs text-neutral-500">
              {failed > 0 && <span className="text-red-400">{failed} failed · </span>}
              {total.toLocaleString()} total rows
            </p>
          </div>
        )}

        {/* Summary on completion */}
        {data.status === 'COMPLETE' && (
          <div className={`mt-6 grid gap-4 ${leftOut ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
            {[
              { label: 'Total rows', value: total },
              { label: 'Imported', value: processed },
              { label: 'Failed', value: failed },
              ...(leftOut ? [{ label: 'Left out', value: leftOut }] : []),
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl bg-neutral-800/50 p-4 text-center">
                <p className="text-2xl font-bold text-white">{stat.value.toLocaleString()}</p>
                <p className="mt-1 text-xs text-neutral-400">{stat.label}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {data.status === 'COMPLETE' && notes.length > 0 && (
        <div className="rounded-2xl border border-neutral-700 bg-neutral-900 p-6 text-sm">
          <h3 className="font-semibold text-white">Clean-up</h3>
          <ul className="mt-2 space-y-1 text-neutral-400">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {linkProblems.length > 0 && (
        <div className="rounded-2xl border border-amber-900 bg-amber-950/40 p-6 text-sm text-amber-300">
          <h3 className="font-semibold">The rows were imported, but a link was not made</h3>
          <ul className="mt-2 space-y-1">
            {linkProblems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Error log */}
      {errors.length > 0 && (
        <div className="rounded-2xl border border-red-900 bg-red-950/40 p-6">
          <h3 className="mb-3 text-sm font-semibold text-red-200">
            {wholeFile ? 'This import failed' : `${errors.length} row${errors.length === 1 ? '' : 's'} failed`}
          </h3>
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-xs text-red-300">
              <thead>
                <tr className="border-b border-red-900">
                  <th className="pb-2 text-left font-semibold">Row</th>
                  <th className="pb-2 text-left font-semibold">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-900/50">
                {errors.slice(0, 50).map((e, i) => (
                  <tr key={i}>
                    <td className="py-1.5 pr-4 font-mono">{e.row || '—'}</td>
                    <td className="py-1.5">{e.error}</td>
                  </tr>
                ))}
                {errors.length > 50 && (
                  <tr>
                    <td colSpan={2} className="py-2 text-red-400">
                      …and {errors.length - 50} more rows
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.status === 'FAILED' && (
        <FailedImportActions importRunId={importRunId} isManager={isManager} problem={data.restartProblem ?? null} />
      )}

      {data.status === 'COMPLETE' && datasetId && isManager && <ReadyCards only={[datasetId]} />}

      {/* CTA */}
      {data.status === 'COMPLETE' && (
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700"
        >
          View data →
        </Link>
      )}

      {data.status === 'MAPPED_PENDING' && (
        <Link
          href={`/imports/${importRunId}/map`}
          className="inline-flex items-center gap-2 rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700"
        >
          Confirm column mappings →
        </Link>
      )}
    </div>
  );
}
