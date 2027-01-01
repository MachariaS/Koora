'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { sessionFetch } from '@/lib/sessionFetch';
import type { SetupView } from '@/lib/setup';

/**
 * Brings back a setup checklist this person hid (F6). Shows nothing when it is
 * on their dashboard, when setup is done, and to Members and Viewers, who are
 * refused it.
 */
export function SetupReminder() {
  const router = useRouter();
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    sessionFetch('/api/setup')
      .then(async (res) => {
        if (!res.ok) return;
        const { hidden, setup } = (await res.json()) as { hidden: boolean; setup: SetupView | null };
        if (hidden && setup) setLeft(setup.steps.filter((s) => !s.done).length);
      })
      .catch(() => undefined);
  }, []);

  async function bringBack() {
    setBusy(true);
    setFailed(false);
    const res = await sessionFetch('/api/setup', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: false }) }).catch(() => null);
    if (res?.ok) {
      router.push('/dashboard');
      return;
    }
    setBusy(false);
    setFailed(true);
  }

  if (left === 0) return null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm">
      <p className="text-neutral-300">
        You hid the setup checklist with {left} {left === 1 ? 'step' : 'steps'} left.
        {failed && (
          <span role="alert" className="ml-2 text-red-300">
            That did not work. Try again.
          </span>
        )}
      </p>
      <button
        type="button"
        onClick={() => void bringBack()}
        disabled={busy}
        className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-semibold text-neutral-200 transition hover:border-teal-500 hover:text-teal-400 disabled:opacity-50"
      >
        Show it on the dashboard
      </button>
    </section>
  );
}
