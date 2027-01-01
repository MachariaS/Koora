'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SetupReminder } from '@/components/help/SetupReminder';
import { STATUS_LABELS, type ThreadStatus } from '@/components/help/status';
import { useDates } from '@/components/DatePrefsProvider';

interface Thread {
  id: string;
  subject: string;
  status: ThreadStatus;
  createdBy: string | null;
  lastMessageAt: string;
  messageCount: number;
}


/** Conversations with Koora Support (O7). New ones start from the Help button. */
export default function HelpPage() {
  const dates = useDates();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/support/threads')
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? 'Could not load your conversations.');
        setThreads(body.threads);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">Help</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Your conversations with Koora Support. To ask something new, use <strong>Help</strong> at the top of any page.
        </p>
      </div>
      <SetupReminder />
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {threads === null && !error && <p className="text-sm text-neutral-500">Loading…</p>}
      {threads?.length === 0 && <p className="text-sm text-neutral-500">No conversations yet.</p>}
      {threads && threads.length > 0 && (
        <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">
          {threads.map((t) => (
            <li key={t.id}>
              <Link href={`/help/${t.id}`} className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-neutral-900/60">
                <span className="min-w-0">
                  <span className="block truncate text-white">{t.subject}</span>
                  <span className="text-xs text-neutral-500">
                    {t.createdBy ?? 'A former member'} · {t.messageCount} message{t.messageCount === 1 ? '' : 's'} ·{' '}
                    {dates.dateTime(t.lastMessageAt, 'medium')}
                  </span>
                </span>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${STATUS_LABELS[t.status].className}`}>
                  {STATUS_LABELS[t.status].label}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
