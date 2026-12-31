'use client';

import Link from 'next/link';
import { use, useCallback, useEffect, useState } from 'react';
import { STATUS_LABELS, type ThreadStatus } from '@/components/help/status';
import { useDates } from '@/components/DatePrefsProvider';

interface Message {
  id: string;
  kind: 'CUSTOMER' | 'STAFF';
  authorName: string;
  body: string;
  hasScreenshot: boolean;
  createdAt: string;
}

interface Thread {
  id: string;
  subject: string;
  status: ThreadStatus;
  pagePath: string | null;
  messages: Message[];
}

/** One conversation with Koora Support (O7). */
export default function HelpThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const dates = useDates();
  const { id } = use(params);
  const [thread, setThread] = useState<Thread | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/support/threads/${id}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? 'Could not load this conversation.');
      return;
    }
    setThread(body.thread);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/support/threads/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: reply }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? 'Your reply could not be sent.');
        return;
      }
      setReply('');
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6">
      <Link href="/help" className="text-sm text-neutral-400 hover:text-neutral-200">
        ← Help
      </Link>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {thread && (
        <>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold text-white">{thread.subject}</h1>
              {thread.pagePath && <p className="mt-1 text-xs text-neutral-500">Asked from {thread.pagePath}</p>}
            </div>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${STATUS_LABELS[thread.status].className}`}>
              {STATUS_LABELS[thread.status].label}
            </span>
          </div>
          <ol className="space-y-3">
            {thread.messages.map((m) => (
              <li
                key={m.id}
                className={`rounded-xl border p-4 ${m.kind === 'STAFF' ? 'border-teal-900 bg-teal-950/30' : 'border-neutral-800'}`}
              >
                <p className="text-xs text-neutral-400">
                  {m.kind === 'STAFF' ? `${m.authorName}, Koora Support` : m.authorName} ·{' '}
                  {dates.dateTime(m.createdAt, 'medium')}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-100">{m.body}</p>
                {m.hasScreenshot && (
                  <a
                    href={`/api/support/threads/${thread.id}/messages/${m.id}/screenshot`}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-xs text-teal-300 hover:underline"
                  >
                    View screenshot
                  </a>
                )}
              </li>
            ))}
          </ol>
          <form onSubmit={send} className="space-y-2">
            <label className="block text-sm">
              <span className="text-neutral-300">{thread.status === 'CLOSED' ? 'Reply to reopen' : 'Reply'}</span>
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={4}
                maxLength={5000}
                className="mt-1 block w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white"
              />
            </label>
            <button
              type="submit"
              disabled={busy || !reply.trim()}
              className="rounded-md bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50"
            >
              {busy ? 'Sending…' : 'Send reply'}
            </button>
          </form>
        </>
      )}
    </main>
  );
}
