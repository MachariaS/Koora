'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

interface Props {
  importRunId: string;
  isManager: boolean;
  /** Why it cannot be started again; null when it can. */
  problem: string | null;
}

/** What to do about a failed import: go back to the first step, or to the data sources. */
export function FailedImportActions({ importRunId, isManager, problem }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startAgain() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/imports/${importRunId}/restart`, { method: 'POST' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? 'Could not start the import again. Try again.');
      }
      router.push(`/imports/${importRunId}/map`);
      // Already on that page when reading the columns failed.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the import again. Try again.');
      setBusy(false);
    }
  }

  const canRestart = isManager && !problem;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {canRestart && (
          <button
            type="button"
            onClick={startAgain}
            disabled={busy}
            className="rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60"
          >
            {busy ? 'Starting again…' : 'Start again'}
          </button>
        )}
        <Link
          href="/data-sources"
          className="rounded-full border border-neutral-700 px-6 py-3 text-sm font-semibold text-neutral-200 transition hover:border-neutral-500"
        >
          Data sources
        </Link>
      </div>
      <p className="text-sm text-neutral-400">
        {canRestart
          ? 'Koora reads the columns again, then you choose how to import them. Your earlier choices are cleared.'
          : (problem ?? 'An Owner or Admin can start this import again.')}
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
