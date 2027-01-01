'use client';

import { useCallback, useEffect, useState } from 'react';
import { useDates } from '@/components/DatePrefsProvider';

type Scope = 'VIEW' | 'SETUP';
type Duration = '24h' | '7d' | '30d';

interface Grant {
  id: string;
  scope: Scope;
  includeRestricted: boolean;
  note: string | null;
  grantedBy: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  state: 'active' | 'expired' | 'revoked';
}

interface SupportState {
  active: Grant | null;
  history: Grant[];
  requests: { id: string; scope: Scope; reason: string; requestedBy: string | null; createdAt: string }[];
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
}

const SCOPES: Record<Scope, { label: string; description: string }> = {
  VIEW: { label: 'View only', description: 'See employees, dashboards and imported files.' },
  SETUP: { label: 'Set up', description: 'View, and also help with sources, mappings and dashboards.' },
};

const DURATIONS: { value: Duration; label: string }[] = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

/**
 * Support access (O6): lets Koora Support into the organisation for a set
 * time. Owners and Admins give, end and restore access; only the Owner can
 * include restricted fields.
 */
export function SupportAccessSection() {
  const dates = useDates();
  const when = (iso: string) => dates.dateTime(iso, 'medium');
  const [state, setState] = useState<SupportState | null>(null);
  const [scope, setScope] = useState<Scope>('VIEW');
  const [duration, setDuration] = useState<Duration>('24h');
  const [note, setNote] = useState('');
  const [includeRestricted, setIncludeRestricted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/organisation/support-access');
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? 'Could not load support access.');
      return;
    }
    setState(body);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function send(url: string, method: string, json?: unknown): Promise<{ grant?: Grant } | null> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        headers: json ? { 'Content-Type': 'application/json' } : undefined,
        body: json ? JSON.stringify(json) : undefined,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? 'Something went wrong.');
        return null;
      }
      await load();
      return body;
    } finally {
      setBusy(false);
    }
  }

  async function grant(e: React.FormEvent) {
    e.preventDefault();
    const done = await send('/api/organisation/support-access', 'POST', {
      scope,
      duration,
      note: note.trim() || undefined,
      includeRestricted,
    });
    if (done) {
      setNote('');
      setIncludeRestricted(false);
      setUndo(null);
    }
  }

  async function revoke(id: string) {
    if (await send(`/api/organisation/support-access/${id}`, 'DELETE')) setUndo(id);
  }

  async function restore(id: string) {
    if (await send(`/api/organisation/support-access/${id}/restore`, 'POST')) setUndo(null);
  }

  if (!state) {
    return (
      <section className="rounded-xl border border-neutral-800 p-6 text-sm text-neutral-400">
        {error ?? 'Loading support access…'}
      </section>
    );
  }

  const isOwner = state.role === 'OWNER';
  const past = state.history.filter((g) => g.state !== 'active');

  return (
    <section className="space-y-5 rounded-xl border border-neutral-800 p-6" aria-labelledby="support-access-heading">
      <div className="space-y-1">
        <h2 id="support-access-heading" className="text-lg font-semibold text-white">
          Support access
        </h2>
        <p className="text-sm text-neutral-400">
          Koora Support cannot see your employees, dashboards or files unless you let them in. Access ends on its own,
          you can end it at any time, and everything Support looks at appears in the audit log below.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-red-900 bg-red-950/50 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}

      {state.requests.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-white">Requests from Koora Support</h3>
          {state.requests.map((r) => (
            <div key={r.id} className="rounded-lg border border-amber-900 bg-amber-950/30 p-3 text-sm">
              <p className="text-amber-100">
                {r.requestedBy ?? 'Koora Support'} asked for <strong>{SCOPES[r.scope].label}</strong> access on{' '}
                {when(r.createdAt)}.
              </p>
              <p className="mt-1 text-neutral-300">“{r.reason}”</p>
              <button
                type="button"
                className="mt-2 text-teal-300 underline-offset-2 hover:underline"
                onClick={() => setScope(r.scope)}
              >
                Use this scope below
              </button>
            </div>
          ))}
        </div>
      )}

      {state.active ? (
        <div className="space-y-2 rounded-lg border border-teal-900 bg-teal-950/30 p-4 text-sm [overflow-wrap:anywhere]">
          <p className="text-teal-100">
            Koora Support has <strong>{SCOPES[state.active.scope].label}</strong> access until{' '}
            {when(state.active.expiresAt)}.
          </p>
          <p className="text-neutral-400">
            Given by {state.active.grantedBy ?? 'a former member'} on {when(state.active.createdAt)}.{' '}
            {state.active.includeRestricted ? 'Restricted fields are included.' : 'Restricted fields stay hidden.'}
          </p>
          {state.active.note && <p className="text-neutral-300">Note: {state.active.note}</p>}
          <button
            type="button"
            disabled={busy}
            onClick={() => revoke(state.active!.id)}
            className="rounded-md border border-red-800 px-3 py-1.5 text-red-200 hover:bg-red-950 disabled:opacity-50"
          >
            End access now
          </button>
        </div>
      ) : (
        undo && (
          <p className="text-sm text-neutral-300" role="status">
            Support access ended.{' '}
            <button
              type="button"
              disabled={busy}
              className="text-teal-300 underline-offset-2 hover:underline"
              onClick={() => restore(undo)}
            >
              Undo
            </button>
          </p>
        )
      )}

      <form onSubmit={grant} className="space-y-4">
        <h3 className="text-sm font-medium text-white">{state.active ? 'Replace access' : 'Give access'}</h3>
        <fieldset className="space-y-2">
          <legend className="text-sm text-neutral-300">What Support can do</legend>
          {(Object.keys(SCOPES) as Scope[]).map((s) => (
            <label key={s} className="flex items-start gap-2 text-sm">
              <input type="radio" name="scope" value={s} checked={scope === s} onChange={() => setScope(s)} className="mt-1" />
              <span>
                <span className="text-white">{SCOPES[s].label}</span>
                <span className="block text-neutral-400">{SCOPES[s].description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="block text-sm">
          <span className="text-neutral-300">For how long</span>
          <select
            value={duration}
            onChange={(e) => setDuration(e.target.value as Duration)}
            className="mt-1 block rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-white"
          >
            {DURATIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-neutral-300">Note for Support (optional)</span>
          <textarea
            value={note}
            maxLength={500}
            rows={2}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 block w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-white"
          />
        </label>
        <label className={`flex items-start gap-2 text-sm ${isOwner ? '' : 'opacity-60'}`}>
          <input
            type="checkbox"
            checked={includeRestricted}
            disabled={!isOwner}
            onChange={(e) => setIncludeRestricted(e.target.checked)}
            className="mt-1"
          />
          <span>
            <span className="text-white">Include restricted fields</span>
            <span className="block text-neutral-400">
              {isOwner ? 'Fields marked restricted (such as pay) become visible to Support.' : 'Only the Owner can allow this.'}
            </span>
          </span>
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50"
        >
          {state.active ? 'Replace access' : 'Give access'}
        </button>
      </form>

      {past.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-white">Earlier access</h3>
          <ul className="divide-y divide-neutral-800 text-sm">
            {past.map((g) => (
              <li key={g.id} className="py-2 text-neutral-400">
                {SCOPES[g.scope].label}, given by {g.grantedBy ?? 'a former member'} on {when(g.createdAt)} —{' '}
                {g.state === 'revoked'
                  ? `ended by ${g.revokedBy ?? 'a former member'} on ${when(g.revokedAt!)}`
                  : `ran out on ${when(g.expiresAt)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
