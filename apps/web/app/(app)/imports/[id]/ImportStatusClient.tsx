'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface ImportRunSnapshot {
  status: string;
  rowsTotal: number | null;
  rowsProcessed: number | null;
  rowsFailed: number | null;
  errorLog: unknown;
  completedAt: string | null;
}

interface Props {
  importRunId: string;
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
    return <span className={`${base} bg-green-100 text-green-700`}>✓ Complete</span>;
  if (status === 'FAILED')
    return <span className={`${base} bg-red-100 text-red-700`}>✗ Failed</span>;
  if (status === 'MAPPED_PENDING')
    return <span className={`${base} bg-amber-100 text-amber-700`}>Awaiting confirmation</span>;
  return (
    <span className={`${base} bg-slate-100 text-slate-600`}>
      <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
      </svg>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

export function ImportStatusClient({ importRunId, initial }: Props) {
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
  const pct = total > 0 ? Math.round((processed / total) * 100) : 0;

  const errors = Array.isArray(data.errorLog)
    ? (data.errorLog as { row: number; error: string }[])
    : [];

  return (
    <div className="space-y-6">
      {/* Status card */}
      <div className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-center justify-between">
          <StatusBadge status={data.status} />
          {data.completedAt && (
            <span className="text-xs text-slate-400">
              Completed {new Date(data.completedAt).toLocaleString()}
            </span>
          )}
        </div>

        {/* Progress bar — visible during processing */}
        {(data.status === 'PROCESSING' || data.status === 'COMPLETE') && total > 0 && (
          <div className="mt-6 space-y-2">
            <div className="flex justify-between text-sm text-slate-600">
              <span>{processed.toLocaleString()} rows processed</span>
              <span>{pct}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-teal-500 transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-xs text-slate-400">
              {failed > 0 && <span className="text-red-500">{failed} failed · </span>}
              {total.toLocaleString()} total rows
            </p>
          </div>
        )}

        {/* Summary on completion */}
        {data.status === 'COMPLETE' && (
          <div className="mt-6 grid grid-cols-3 gap-4">
            {[
              { label: 'Total rows', value: total },
              { label: 'Imported', value: processed - failed },
              { label: 'Failed', value: failed },
            ].map((stat) => (
              <div key={stat.label} className="rounded-2xl bg-slate-50 p-4 text-center">
                <p className="text-2xl font-bold text-slate-800">{stat.value.toLocaleString()}</p>
                <p className="mt-1 text-xs text-slate-500">{stat.label}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Error log */}
      {errors.length > 0 && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6">
          <h3 className="mb-3 text-sm font-semibold text-red-800">
            {errors.length} row{errors.length === 1 ? '' : 's'} failed
          </h3>
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-xs text-red-700">
              <thead>
                <tr className="border-b border-red-200">
                  <th className="pb-2 text-left font-semibold">Row</th>
                  <th className="pb-2 text-left font-semibold">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-100">
                {errors.slice(0, 50).map((e) => (
                  <tr key={e.row}>
                    <td className="py-1.5 pr-4 font-mono">{e.row}</td>
                    <td className="py-1.5">{e.error}</td>
                  </tr>
                ))}
                {errors.length > 50 && (
                  <tr>
                    <td colSpan={2} className="py-2 text-red-500">
                      …and {errors.length - 50} more rows
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
