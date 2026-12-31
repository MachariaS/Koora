'use client';

import { useCallback, useEffect, useState } from 'react';
import { useDates } from '@/components/DatePrefsProvider';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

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

interface OwnerTransfer {
  fromUserId: string;
  fromName: string | null;
  toUserId: string;
  toName: string | null;
  expiresAt: string;
}

interface TeamState {
  members: Member[];
  invites: Invite[];
  ownerTransfer: OwnerTransfer | null;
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

const ROLE_LABELS: Record<Role, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member', VIEWER: 'Viewer' };
const ROLE_HELP: Record<Role, string> = {
  OWNER: 'Everything, including deleting the organisation and handing it on. There is one Owner.',
  ADMIN: 'Connects data, manages the team and approves metrics. Sees restricted fields.',
  MEMBER: 'Builds dashboards and uses the agent. Cannot see restricted fields or change data sources.',
  VIEWER: 'Looks at dashboards and exports them. Cannot change anything or use the agent.',
};
/** Roles an invite or role change can give: the Owner role moves only by transfer. */
const GRANTABLE: Role[] = ['ADMIN', 'MEMBER', 'VIEWER'];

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
  const dates = useDates();
  const { onError } = props;
  const [team, setTeam] = useState<TeamState | null>(null);
  const [fields, setFields] = useState<FieldAccess[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');
  const [transferTo, setTransferTo] = useState('');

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

  async function resend(i: Invite) {
    setBusy(true);
    onError(null);
    setNotice(null);
    try {
      const res = await send<{ invite: Invite; emailed: boolean; signUpUrl: string }>(`/api/team/invites/${i.id}/resend`, 'POST');
      setUndo(null);
      setNotice(
        res.emailed
          ? `We emailed ${i.email} again. The invite now lasts until ${dates.date(res.invite.expiresAt, 'medium')}.`
          : `Email is not set up, so send ${i.email} this link yourself: ${res.signUpUrl}. The invite now lasts until ${dates.date(res.invite.expiresAt, 'medium')}.`,
      );
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not resend the invite.');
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
  // The Owner's role changes only by transfer. Organisations from before O3
  // may have a second Owner, whom the Owner can still move to another role.
  const mayChange = (m: Member) => team.canManage && (m.role !== 'OWNER' || (isOwner && m.id !== team.me.id));
  const admins = team.members.filter((m) => m.role === 'ADMIN');
  const transfer = team.ownerTransfer;
  const until = (iso: string) => dates.date(iso, 'medium');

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
      {transfer && transfer.toUserId === team.me.id && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-xs text-teal-100">
          <span>
            {transfer.fromName ?? 'The Owner'} has offered you ownership of this organisation, until {until(transfer.expiresAt)}. If
            you accept, you become the Owner and they become an Admin.
          </span>
          <span className="flex gap-2">
            <button className={BUTTON} disabled={busy} onClick={() => void run(() => send('/api/team/owner-transfer', 'PATCH', { accept: true }))}>
              Accept
            </button>
            <button className={BUTTON} disabled={busy} onClick={() => void run(() => send('/api/team/owner-transfer', 'PATCH', { accept: false }))}>
              Decline
            </button>
          </span>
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
                    // An Owner cannot be put back by a role change, so that one has no undo.
                    const back = m.role === 'OWNER' ? null : { url: `/api/team/members/${m.id}`, method: 'PATCH', body: { role: m.role } };
                    void run(
                      () => send(`/api/team/members/${m.id}`, 'PATCH', { role: next }),
                      back && { message: `${m.name ?? m.email} is now ${ROLE_LABELS[next]}.`, ...back },
                    );
                  }}
                >
                  {m.role === 'OWNER' && (
                    <option value="OWNER" disabled>
                      Owner
                    </option>
                  )}
                  {GRANTABLE.map((r) => (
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
                  · until {until(i.expiresAt)}
                  {i.invitedBy && ` · invited by ${i.invitedBy}`}
                </span>
              </p>
              {team.canManage && (
                <span className="flex shrink-0 gap-2">
                  <button className={BUTTON} disabled={busy} onClick={() => void resend(i)}>
                    Resend
                  </button>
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
                </span>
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
              {GRANTABLE.map((r) => (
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
            {ROLE_HELP[role]} Invites last 7 days.
            {!team.emailConfigured && ' Email is not set up, so you will get a link to send yourself.'}
          </p>
        </form>
      )}

      {isOwner && (
        <div className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
          <div>
            <p className="text-sm font-medium text-neutral-100">Transfer ownership</p>
            <p className="text-xs text-neutral-400">
              Hand the organisation to an Admin. Nothing changes until they accept; then they become the Owner and you
              become an Admin.
            </p>
          </div>
          {transfer ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-300">
              <span>
                Waiting for {transfer.toName ?? 'the Admin'} to accept, until {until(transfer.expiresAt)}.
              </span>
              <button className={BUTTON} disabled={busy} onClick={() => void run(() => send('/api/team/owner-transfer', 'DELETE'))}>
                Withdraw
              </button>
            </div>
          ) : admins.length === 0 ? (
            <p className="text-xs text-neutral-500">Make someone an Admin first: ownership can only go to an Admin.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <select className={INPUT} value={transferTo} aria-label="Admin to offer ownership to" onChange={(e) => setTransferTo(e.target.value)}>
                <option value="">Choose an Admin</option>
                {admins.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name ?? a.email}
                  </option>
                ))}
              </select>
              <button
                className={BUTTON}
                disabled={busy || !transferTo}
                onClick={() =>
                  void run(async () => {
                    await send('/api/team/owner-transfer', 'POST', { userId: transferTo });
                    setTransferTo('');
                  })
                }
              >
                Offer ownership
              </button>
            </div>
          )}
        </div>
      )}
      {!isOwner && transfer && transfer.toUserId !== team.me.id && team.canManage && (
        <p className="text-xs text-neutral-500">
          {transfer.fromName ?? 'The Owner'} has offered ownership to {transfer.toName ?? 'an Admin'}, until {until(transfer.expiresAt)}.
        </p>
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
