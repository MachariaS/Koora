'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/** Asks for a share link's password; a correct one sets the cookie and reloads the view. */
export function SharePasswordForm({ token, dashboardName }: { token: string; dashboardName: string }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/share/${token}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not open this link.');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this link.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-8">
      <h1 className="text-lg font-semibold text-white">{dashboardName}</h1>
      <p className="mt-1 text-sm text-neutral-500">This shared dashboard needs a password.</p>
      <label htmlFor="share-password" className="mt-6 block text-xs font-medium text-neutral-400">
        Password
      </label>
      <input
        id="share-password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="mt-1.5 w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white outline-none focus:border-teal-500"
      />
      {error && <p className="mt-2 text-xs text-red-400" role="alert">{error}</p>}
      <button
        type="submit"
        disabled={busy || !password}
        className="mt-5 w-full rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50"
      >
        {busy ? 'Checking…' : 'Open dashboard'}
      </button>
    </form>
  );
}
