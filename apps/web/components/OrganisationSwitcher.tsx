'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { sessionFetch } from '@/lib/sessionFetch';

interface Membership {
  organisationId: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
  managedBy: string | null;
  active: boolean;
}

interface Invitation {
  id: string;
  organisationName: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
}

interface Workspaces {
  organisations: Membership[];
  invitations: Invitation[];
  current: { id: string; name: string; canManage: boolean };
}

const ROLE: Record<Membership['role'], string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member', VIEWER: 'Viewer' };

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await sessionFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? 'Something went wrong.');
  return json;
}

/**
 * The organisation being worked in, and a menu to switch to another one,
 * accept an invite, or start a new organisation (F4.2). A switch reloads the
 * app so every page reads the new organisation.
 */
export function OrganisationSwitcher() {
  const [data, setData] = useState<Workspaces | null>(null);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [managed, setManaged] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await sessionFetch('/api/workspaces');
    if (res.ok) setData((await res.json()) as Workspaces);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      window.location.assign('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  if (!data) return null;
  const others = data.organisations.filter((o) => !o.active);
  const current = data.organisations.find((o) => o.active);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex max-w-[220px] items-center gap-2 min-[1120px]:max-w-[135px] min-[1400px]:max-w-[220px] rounded-lg border border-neutral-800 px-3 py-1.5 text-sm text-neutral-200 transition hover:border-neutral-700"
      >
        <span className="truncate" title={data.current.name}>{data.current.name}</span>
        {data.invitations.length > 0 && (
          <span className="rounded-full bg-teal-500/20 px-1.5 text-[10px] font-semibold text-teal-300">{data.invitations.length}</span>
        )}
        <svg className="h-3 w-3 shrink-0 text-neutral-500" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 4.5L6 7.5 9 4.5" /></svg>
      </button>

      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-2 w-72 rounded-xl border border-neutral-800 bg-neutral-900 p-2 shadow-2xl">
          {current && (
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium text-white">{current.name}</p>
              <p className="text-[11px] text-neutral-500">
                {ROLE[current.role]}
                {current.managedBy ? ` · managed by ${current.managedBy}` : ''}
              </p>
            </div>
          )}

          {others.length > 0 && (
            <>
              <p className="mt-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Switch to</p>
              <ul className="max-h-60 overflow-y-auto">
                {others.map((o) => (
                  <li key={o.organisationId}>
                    <button
                      role="menuitem"
                      disabled={busy}
                      onClick={() => void run(() => post('/api/workspaces/switch', { organisationId: o.organisationId }))}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white disabled:opacity-50"
                    >
                      <span className="truncate">{o.name}</span>
                      <span className="shrink-0 text-[11px] text-neutral-500">{ROLE[o.role]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {data.invitations.length > 0 && (
            <>
              <p className="mt-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Invites</p>
              <ul>
                {data.invitations.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2 px-2 py-1.5 text-sm text-neutral-300">
                    <span className="truncate">
                      {i.organisationName} <span className="text-[11px] text-neutral-500">as {ROLE[i.role]}</span>
                    </span>
                    <button
                      disabled={busy}
                      onClick={() => void run(() => post(`/api/workspaces/invites/${i.id}/accept`))}
                      className="shrink-0 rounded-md bg-teal-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
                    >
                      Join
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="mt-2 border-t border-neutral-800 pt-2">
            {creating ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => post('/api/workspaces', { name, managed: data.current.canManage && managed }));
                }}
                className="space-y-2 px-2 py-1"
              >
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Organisation name"
                  aria-label="New organisation name"
                  maxLength={80}
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-sm text-white outline-none focus:border-teal-500"
                />
                {data.current.canManage && (
                  <label className="flex items-center gap-2 text-[11px] text-neutral-400">
                    <input type="checkbox" checked={managed} onChange={(e) => setManaged(e.target.checked)} />
                    Client of {data.current.name} (its reports carry your branding)
                  </label>
                )}
                <button
                  type="submit"
                  disabled={busy || name.trim().length < 2}
                  className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
                >
                  {busy ? 'Creating…' : 'Create and switch'}
                </button>
              </form>
            ) : (
              <button
                onClick={() => setCreating(true)}
                className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-neutral-300 hover:bg-neutral-800 hover:text-white"
              >
                New organisation…
              </button>
            )}
          </div>

          {error && <p className="px-2 pt-2 text-xs text-red-400" role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
