'use client';

import { useEffect, useState } from 'react';
import { useClerk } from '@clerk/nextjs';

interface OrganisationInfo {
  name: string;
  canDelete: boolean;
}

/**
 * Deleting the organisation (F3.9), for its Owner only. It removes every
 * upload, record and member account in Koora and cannot be undone, so the
 * Owner types the organisation's name to confirm.
 */
export function DeleteOrganisationSection() {
  const { signOut } = useClerk();
  const [org, setOrg] = useState<OrganisationInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/organisation')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OrganisationInfo | null) => setOrg(data))
      .catch(() => setOrg(null));
  }, []);

  if (!org?.canDelete) return null;
  const matches = typed.trim() === org.name.trim();

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/organisation', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: typed }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; switchedTo?: string | null };
      if (!res.ok) throw new Error(data.error ?? 'Could not delete the organisation.');
      // Still in another organisation: carry on there instead of signing out.
      if (data.switchedTo) window.location.assign('/dashboard');
      else await signOut({ redirectUrl: '/' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the organisation.');
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Delete organisation</h2>
        <p className="text-sm text-neutral-400">
          Removes {org.name} from Koora: every uploaded file, person, dashboard, metric and setting, and the Koora
          accounts of everyone in it who belongs to no other organisation. This cannot be undone. Download what you need from Data sources first.
        </p>
      </div>
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs font-medium text-red-400 transition hover:bg-red-500/10"
        >
          Delete organisation…
        </button>
      ) : (
        <div className="space-y-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4">
          <label className="block text-xs text-neutral-300" htmlFor="confirm-org-name">
            Type <span className="font-semibold text-white">{org.name}</span> to confirm.
          </label>
          <input
            id="confirm-org-name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-100 focus:border-red-500 focus:outline-none"
          />
          <div className="flex gap-2">
            <button
              onClick={() => void remove()}
              disabled={!matches || busy}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-red-500 disabled:opacity-40"
            >
              {busy ? 'Deleting…' : 'Delete everything'}
            </button>
            <button
              onClick={() => {
                setOpen(false);
                setTyped('');
              }}
              disabled={busy}
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-300 transition hover:border-neutral-500"
            >
              Cancel
            </button>
          </div>
          {error && <p className="text-xs text-red-300">{error}</p>}
        </div>
      )}
    </section>
  );
}
