'use client';

import { useCallback, useEffect, useState } from 'react';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER';

interface Member {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  joinedAt: string;
}

interface Invite {
  id: string;
  email: string;
  role: Role;
  invitedBy: string | null;
  expiresAt: string;
  revoked: boolean;
}

interface TeamState {
  members: Member[];
  invites: Invite[];
  me: { id: string; role: Role };
  canManage: boolean;
  emailConfigured: boolean;
}

interface FieldAccess {
  id: string | null;
  key: string;
  label: string;
  dataset: string;
  restricted: boolean;
  fixed: boolean;
}

/** Undo for the last change: the request that puts it back. */
type Undo = { message: string; url: string; method: string; body?: unknown };

const ROLE_LABELS: Record<Role, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' };
const ROLE_HELP: Record<Role, string> = {
  OWNER: 'Everything, including making other Owners.',
  ADMIN: 'Connects data, manages the team and approves metrics. Sees restricted fields.',
  MEMBER: 'Uses dashboards and the agent. Cannot see restricted fields or change data sources.',
};

async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data as T;
}

const BUTTON = 'shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50';
const INPUT = 'rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-none';

/**
 * Team (F3.6): who is in the organisation and their roles, invites by email,
 * and, for Owners and Admins, which fields are restricted to them.
 */
export function TeamSection(props: { onError: (message: string | null) => void }) {
  const { onError } = props;
  const [team, setTeam] = useState<TeamState | null>(null);
  const [fields, setFields] = useState<FieldAccess[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');

  const load = useCallback(async () => {
    try {
      const t = await send<TeamState>('/api/team', 'GET');
      setTeam(t);
      if (t.canManage) setFields((await send<{ fields: FieldAccess[] }>('/api/team/fields', 'GET')).fields);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not load the team.');
    }
  }, [onError]);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, nextUndo: Undo | null = null) {
    setBusy(true);
    onError(null);
    setNotice(null);
    try {
      await fn();
      setUndo(nextUndo);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function invite() {
    setBusy(true);
    onError(null);
    setNotice(null);
    try {
      const res = await send<{ invite: Invite; emailed: boolean; signUpUrl: string }>('/api/team', 'POST', { email, role });
      setUndo({
        message: `Invited ${res.invite.email} as ${ROLE_LABELS[res.invite.role]}.`,
        url: `/api/team/invites/${res.invite.id}`,
        method: 'PATCH',
        body: { revoked: true },
      });
      setNotice(
        res.emailed
          ? `We emailed ${res.invite.email}. They join when they sign up with that address.`
          : `Email is not set up, so send ${res.invite.email} this link yourself: ${res.signUpUrl}. They join when they sign up with that address.`,
      );
      setEmail('');
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not send the invite.');
    } finally {
      setBusy(false);
    }
  }

  if (!team) {
    return (
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-white">Team</h2>
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      </section>
    );
  }

  const isOwner = team.me.role === 'OWNER';
  // Only an Owner may grant, change or remove the Owner role.
  const grantable: Role[] = isOwner ? ['OWNER', 'ADMIN', 'MEMBER'] : ['ADMIN', 'MEMBER'];
  const mayChange = (m: Member) => team.canManage && (isOwner || m.role !== 'OWNER');

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Team</h2>
        <p className="text-sm text-neutral-400">
          {team.canManage
            ? 'Invite people by email and choose what they can do.'
            : `You are a ${ROLE_LABELS[team.me.role]}. Owners and Admins manage the team.`}
        </p>
      </div>

      {undo && (
        <div className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs text-neutral-300">
          <span>{undo.message}</span>
          <button className={BUTTON} disabled={busy} onClick={() => void run(() => send(undo.url, undo.method, undo.body))}>
            Undo
          </button>
        </div>
      )}
      {notice && (
        <p className="break-all rounded-xl bg-teal-500/10 px-4 py-2 text-xs text-teal-200 ring-1 ring-teal-500/30">{notice}</p>
      )}

      <div className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 bg-neutral-900/60">
        {team.members.map((m) => (
          <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm text-neutral-100">
                {m.name ?? m.email}
                {m.id === team.me.id && <span className="text-neutral-500"> (you)</span>}
              </p>
              {m.name && <p className="truncate text-xs text-neutral-500">{m.email}</p>}
            </div>
            {mayChange(m) ? (
              <div className="flex items-center gap-2">
                <select
                  className={INPUT}
                  value={m.role}
                  disabled={busy}
                  aria-label={`Role for ${m.name ?? m.email}`}
                  onChange={(e) => {
                    const next = e.target.value as Role;
                    void run(() => send(`/api/team/members/${m.id}`, 'PATCH', { role: next }), {
                      message: `${m.name ?? m.email} is now ${ROLE_LABELS[next]}.`,
                      url: `/api/team/members/${m.id}`,
                      method: 'PATCH',
                      body: { role: m.role },
                    });
                  }}
                >
                  {grantable.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                {m.id !== team.me.id && (
                  <button
                    className={BUTTON}
                    disabled={busy}
                    onClick={() =>
                      void run(() => send(`/api/team/members/${m.id}`, 'DELETE'), {
                        message: `Removed ${m.name ?? m.email} from the organisation.`,
                        url: '/api/team/members/restore',
                        method: 'POST',
                        body: { userId: m.id, role: m.role },
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            ) : (
              <span className="text-xs text-neutral-400">{ROLE_LABELS[m.role]}</span>
            )}
          </div>
        ))}
      </div>

      {team.invites.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">Waiting to join</p>
          {team.invites.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3">
              <p className="text-xs text-neutral-300">
                {i.email} · {ROLE_LABELS[i.role]}
                <span className="text-neutral-500">
                  {' '}
                  · until {new Date(i.expiresAt).toLocaleDateString()}
                  {i.invitedBy && ` · invited by ${i.invitedBy}`}
                </span>
              </p>
              {team.canManage && (isOwner || i.role !== 'OWNER') && (
                <button
                  className={BUTTON}
                  disabled={busy}
                  onClick={() =>
                    void run(() => send(`/api/team/invites/${i.id}`, 'PATCH', { revoked: true }), {
                      message: `Revoked the invite for ${i.email}.`,
                      url: `/api/team/invites/${i.id}`,
                      method: 'PATCH',
                      body: { revoked: false },
                    })
                  }
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {team.canManage && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim()) void invite();
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              className={`${INPUT} min-w-[16rem] flex-1`}
              placeholder="name@company.com"
              aria-label="Email to invite"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <select className={INPUT} value={role} aria-label="Role for the invite" onChange={(e) => setRole(e.target.value as Role)}>
              {grantable.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <button type="submit" className={BUTTON} disabled={busy || !email.trim()}>
              Invite
            </button>
          </div>
          <p className="text-xs text-neutral-500">
            {ROLE_HELP[role]} Invites last 14 days.
            {!team.emailConfigured && ' Email is not set up, so you will get a link to send yourself.'}
          </p>
        </form>
      )}

      {team.canManage && fields && <RestrictedFields fields={fields} busy={busy} run={run} />}
    </section>
  );
}

function RestrictedFields(props: {
  fields: FieldAccess[];
  busy: boolean;
  run: (fn: () => Promise<unknown>, undo?: Undo | null) => Promise<void>;
}) {
  const { fields, busy, run } = props;
  return (
    <div className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <div>
        <p className="text-sm font-medium text-neutral-100">Restricted fields</p>
        <p className="text-xs text-neutral-400">
          Only Owners and Admins can build or read a card that uses a restricted field. The agent never sees it,
          and Members cannot run a metric that uses it.
        </p>
      </div>
      {fields.length === 0 ? (
        <p className="text-xs text-neutral-500">No custom fields yet.</p>
      ) : (
        fields.map((f) => (
          <label key={f.key} className="flex items-center justify-between gap-3 text-xs text-neutral-300">
            <span>
              {f.dataset}: {f.label}
              {f.fixed && <span className="text-neutral-600"> (always restricted)</span>}
            </span>
            <input
              type="checkbox"
              className="h-4 w-4 accent-teal-400"
              checked={f.restricted}
              disabled={busy || f.fixed || !f.id}
              onChange={(e) => {
                const restricted = e.target.checked;
                void run(() => send(`/api/team/fields/${f.id}`, 'PATCH', { restricted }), {
                  message: `${f.label} is ${restricted ? 'now restricted' : 'no longer restricted'}.`,
                  url: `/api/team/fields/${f.id}`,
                  method: 'PATCH',
                  body: { restricted: !restricted },
                });
              }}
            />
          </label>
        ))
      )}
    </div>
  );
}
