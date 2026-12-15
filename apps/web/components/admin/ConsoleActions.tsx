'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Buttons and small forms on the console pages (O5). Each one refreshes the page when it works. */

const BUTTON = 'rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:bg-neutral-800 disabled:opacity-50';
const PRIMARY = 'rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-500 disabled:opacity-50';
const INPUT = 'rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100';

async function send(url: string, method: string, body?: unknown): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: typeof data.error === 'string' ? data.error : `That didn’t work (${res.status}).` };
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Koora could not be reached. Check your connection and try again.' };
  }
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<(() => Promise<void>) | null>(null);

  async function run(url: string, method: string, body: unknown, done: (data: Record<string, unknown>) => { message?: string; undo?: () => Promise<void> } | void) {
    setBusy(true);
    setError(null);
    setMessage(null);
    setUndo(null);
    const result = await send(url, method, body);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    const after = done(result.data);
    if (after?.message) setMessage(after.message);
    if (after?.undo) setUndo(() => after.undo!);
    router.refresh();
    return true;
  }

  const status = (
    <>
      {error && <span className="text-xs text-red-400">{error}</span>}
      {message && (
        <span className="text-xs text-neutral-400">
          {message}
          {undo && (
            <button
              type="button"
              className="ml-2 text-teal-300 hover:underline"
              onClick={async () => {
                const fn = undo;
                setUndo(null);
                setMessage(null);
                await fn();
                router.refresh();
              }}
            >
              Undo
            </button>
          )}
        </span>
      )}
    </>
  );
  return { busy, run, status, setError };
}

export function AddNoteForm({ organisationId }: { organisationId: string }) {
  const [body, setBody] = useState('');
  const { busy, run, status } = useAction();
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(`/api/admin/organisations/${organisationId}/notes`, 'POST', { body }, () => ({ message: 'Note added.' }));
        if (ok) setBody('');
      }}
    >
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={4000}
        placeholder="Only Koora staff see these notes."
        className={`${INPUT} w-full`}
        aria-label="New note"
      />
      <div className="flex items-center gap-3">
        <button className={PRIMARY} disabled={busy || !body.trim()}>
          Add note
        </button>
        {status}
      </div>
    </form>
  );
}

export function DeleteNoteButton({ organisationId, noteId }: { organisationId: string; noteId: string }) {
  const { busy, run, status } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className="text-xs text-neutral-500 hover:text-red-300"
        disabled={busy}
        onClick={() =>
          run(`/api/admin/organisations/${organisationId}/notes/${noteId}`, 'DELETE', undefined, (data) => {
            const body = (data.deleted as { body: string }).body;
            return {
              message: 'Note deleted.',
              undo: async () => {
                await send(`/api/admin/organisations/${organisationId}/notes`, 'POST', { body });
              },
            };
          })
        }
      >
        Delete
      </button>
      {status}
    </span>
  );
}

export function FlagToggle({ organisationId, flagKey, enabled, label }: { organisationId: string; flagKey: string; enabled: boolean; label: string }) {
  const { busy, run, status } = useAction();
  const url = `/api/admin/organisations/${organisationId}/flags`;
  return (
    <span className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={label}
        disabled={busy}
        className={`${BUTTON} ${enabled ? 'border-teal-700 text-teal-300' : ''}`}
        onClick={() =>
          run(url, 'PUT', { key: flagKey, enabled: !enabled }, (data) => {
            const previous = data.previous as boolean;
            return {
              message: `${label} turned ${enabled ? 'off' : 'on'}.`,
              undo: async () => {
                await send(url, 'PUT', { key: flagKey, enabled: previous });
              },
            };
          })
        }
      >
        {enabled ? 'On' : 'Off'}
      </button>
      {status}
    </span>
  );
}

export function ResendInviteButton({ inviteId }: { inviteId: string }) {
  const { busy, run, status } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={() =>
          run(`/api/admin/invites/${inviteId}/resend`, 'POST', undefined, (data) => ({
            message: data.emailed ? 'Sent again; it lasts seven more days.' : 'Extended seven days, but email is not set up, so nothing was sent.',
          }))
        }
      >
        Resend
      </button>
      {status}
    </span>
  );
}

export function ForceSignOutButton({ userId, email }: { userId: string; email: string }) {
  const { busy, run, status } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={() => {
          if (!window.confirm(`Sign ${email} out on every device? They can sign in again straight away.`)) return;
          void run(`/api/admin/users/${userId}/sign-out`, 'POST', undefined, (data) => ({
            message: `Ended ${data.signedOut as number} session${data.signedOut === 1 ? '' : 's'}.`,
          }));
        }}
      >
        Sign out everywhere
      </button>
      {status}
    </span>
  );
}

function localInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function AnnouncementForm({ organisations }: { organisations: { id: string; name: string }[] }) {
  const now = new Date();
  const [message, setMessage] = useState('');
  const [tone, setTone] = useState<'INFO' | 'WARNING'>('INFO');
  const [organisationId, setOrganisationId] = useState('');
  const [startsAt, setStartsAt] = useState(localInput(now));
  const [endsAt, setEndsAt] = useState(localInput(new Date(now.getTime() + 86_400_000)));
  const { busy, run, status } = useAction();
  return (
    <form
      className="space-y-3 rounded-2xl border border-neutral-800 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(
          '/api/admin/announcements',
          'POST',
          {
            organisationId: organisationId || null,
            message,
            tone,
            startsAt: new Date(startsAt).toISOString(),
            endsAt: new Date(endsAt).toISOString(),
          },
          () => ({ message: 'Announcement scheduled.' }),
        );
        if (ok) setMessage('');
      }}
    >
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={2}
        maxLength={280}
        placeholder="What everyone should know, in a sentence or two."
        className={`${INPUT} w-full`}
        aria-label="Message"
      />
      <div className="flex flex-wrap items-end gap-3 text-xs text-neutral-400">
        <label className="flex flex-col gap-1">
          Who sees it
          <select value={organisationId} onChange={(e) => setOrganisationId(e.target.value)} className={INPUT}>
            <option value="">Every organisation</option>
            {organisations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Tone
          <select value={tone} onChange={(e) => setTone(e.target.value as 'INFO' | 'WARNING')} className={INPUT}>
            <option value="INFO">Information</option>
            <option value="WARNING">Warning</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Starts (your time)
          <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={INPUT} />
        </label>
        <label className="flex flex-col gap-1">
          Ends (your time)
          <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={INPUT} />
        </label>
        <button className={PRIMARY} disabled={busy || !message.trim()}>
          Schedule
        </button>
      </div>
      <div>{status}</div>
    </form>
  );
}

export function EndAnnouncementButton({ id }: { id: string }) {
  const { busy, run, status } = useAction();
  const url = `/api/admin/announcements/${id}`;
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={() =>
          run(url, 'PATCH', { endsAt: 'now' }, (data) => {
            const previous = data.previous as string;
            return {
              message: 'Ended.',
              undo: async () => {
                await send(url, 'PATCH', { endsAt: previous });
              },
            };
          })
        }
      >
        End now
      </button>
      {status}
    </span>
  );
}

/** Asks the organisation for support access (O6); its Owner and Admins get an email. */
export function RequestAccessForm({ organisationId, defaultReason = '' }: { organisationId: string; defaultReason?: string }) {
  const [scope, setScope] = useState<'VIEW' | 'SETUP'>('VIEW');
  const [reason, setReason] = useState(defaultReason);
  const { busy, run, status } = useAction();
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(`/api/admin/organisations/${organisationId}/access-requests`, 'POST', { scope, reason }, (data) => ({
          message: data.emailed ? 'Request sent by email.' : 'Request saved. Email is not set up, so tell the organisation yourself.',
        }));
        if (ok) setReason('');
      }}
    >
      <select value={scope} onChange={(e) => setScope(e.target.value as 'VIEW' | 'SETUP')} className={INPUT} aria-label="Scope">
        <option value="VIEW">View only</option>
        <option value="SETUP">Set up</option>
      </select>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={500}
        placeholder="Why Support needs access (the organisation sees this)"
        className={`${INPUT} w-full`}
        aria-label="Reason"
      />
      <div className="flex items-center gap-3">
        <button className={PRIMARY} disabled={busy || reason.trim().length < 5}>
          Ask for access
        </button>
        {status}
      </div>
    </form>
  );
}

/** Starts a sync under a set-up grant (O6). */
export function SupportSyncButton({ organisationId, sourceId }: { organisationId: string; sourceId: string }) {
  const { busy, run, status } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={() =>
          run(`/api/admin/organisations/${organisationId}/sources/${sourceId}/sync`, 'POST', undefined, (data) => ({
            message: data.jobName === 'detect-columns' ? 'Detecting columns.' : 'Sync started.',
          }))
        }
      >
        Sync now
      </button>
      {status}
    </span>
  );
}

type ThreadStatus = 'OPEN' | 'WAITING' | 'CLOSED';
const THREAD_STATUS_LABELS: Record<ThreadStatus, string> = { OPEN: 'Open', WAITING: 'Waiting on customer', CLOSED: 'Closed' };

/** Replies to a help thread, or adds an internal note (O7). Saved replies fill the box. */
export function StaffReplyForm({ threadId, savedReplies }: { threadId: string; savedReplies: { id: string; title: string; body: string }[] }) {
  const [message, setMessage] = useState('');
  const [internal, setInternal] = useState(false);
  const [status, setStatus] = useState<'' | ThreadStatus>('');
  const { busy, run, status: feedback } = useAction();
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(
          `/api/admin/support/threads/${threadId}/messages`,
          'POST',
          { message, internal, ...(status ? { status } : {}) },
          (data) => ({
            message: internal ? 'Note added.' : data.emailed ? 'Reply sent and emailed.' : 'Reply sent. Email is not set up, so it shows in the app only.',
          }),
        );
        if (ok) {
          setMessage('');
          setStatus('');
        }
      }}
    >
      {savedReplies.length > 0 && (
        <select
          className={INPUT}
          aria-label="Saved reply"
          value=""
          onChange={(e) => {
            const r = savedReplies.find((x) => x.id === e.target.value);
            if (r) setMessage((m) => (m.trim() ? `${m}\n\n${r.body}` : r.body));
          }}
        >
          <option value="">Insert a saved reply…</option>
          {savedReplies.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </select>
      )}
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={6}
        maxLength={5000}
        className={`${INPUT} w-full ${internal ? 'border-amber-700' : ''}`}
        aria-label={internal ? 'Internal note' : 'Reply'}
        placeholder={internal ? 'Only Koora staff see notes.' : 'The customer sees this in Koora and by email.'}
      />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-neutral-300">
          <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
          Internal note
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value as '' | ThreadStatus)} className={INPUT} aria-label="Status after sending">
          <option value="">{internal ? 'Keep status' : 'Then: waiting on customer'}</option>
          {(Object.keys(THREAD_STATUS_LABELS) as ThreadStatus[]).map((s) => (
            <option key={s} value={s}>
              Then: {THREAD_STATUS_LABELS[s].toLowerCase()}
            </option>
          ))}
        </select>
        <button className={PRIMARY} disabled={busy || !message.trim()}>
          {internal ? 'Add note' : 'Send reply'}
        </button>
        {feedback}
      </div>
    </form>
  );
}

/** Sets a thread's status, with undo (O7). */
export function ThreadStatusButtons({ threadId, current }: { threadId: string; current: ThreadStatus }) {
  const { busy, run, status } = useAction();
  const url = `/api/admin/support/threads/${threadId}`;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {(Object.keys(THREAD_STATUS_LABELS) as ThreadStatus[])
        .filter((s) => s !== current)
        .map((s) => (
          <button
            key={s}
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={() =>
              run(url, 'PATCH', { status: s }, (data) => ({
                message: `Marked ${THREAD_STATUS_LABELS[s].toLowerCase()}.`,
                undo: async () => {
                  await send(url, 'PATCH', { status: data.previous });
                },
              }))
            }
          >
            Mark {THREAD_STATUS_LABELS[s].toLowerCase()}
          </button>
        ))}
      {status}
    </span>
  );
}

/** Adds a saved reply (O7). */
export function SavedReplyForm() {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const { busy, run, status } = useAction();
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run('/api/admin/support/replies', 'POST', { title, body }, () => ({ message: 'Saved.' }));
        if (ok) {
          setTitle('');
          setBody('');
        }
      }}
    >
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Name" className={`${INPUT} w-full`} aria-label="Name" />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={5000} className={`${INPUT} w-full`} aria-label="Reply text" />
      <div className="flex items-center gap-3">
        <button className={PRIMARY} disabled={busy || !title.trim() || !body.trim()}>
          Save reply
        </button>
        {status}
      </div>
    </form>
  );
}

/** Deletes a saved reply, with undo (O7). */
export function DeleteSavedReplyButton({ id }: { id: string }) {
  const { busy, run, status } = useAction();
  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        className="text-xs text-neutral-500 hover:text-red-300"
        disabled={busy}
        onClick={() =>
          run(`/api/admin/support/replies/${id}`, 'DELETE', undefined, (data) => {
            const deleted = data.deleted as { title: string; body: string };
            return {
              message: 'Deleted.',
              undo: async () => {
                await send('/api/admin/support/replies', 'POST', deleted);
              },
            };
          })
        }
      >
        Delete
      </button>
      {status}
    </span>
  );
}
