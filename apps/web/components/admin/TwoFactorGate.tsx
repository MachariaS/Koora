'use client';

import { useState } from 'react';
import { SignOutButton } from '@clerk/nextjs';

const PRIMARY =
  'rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50';

async function post(url: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new Error('Koora could not be reached. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `That didn’t work (${res.status}).`);
  return data;
}

// A full load, so every console page is built again with the new cookie.
const openConsole = () => window.location.reload();

/**
 * The console's second step (O4). The first visit sets up an authenticator app
 * and gives backup codes; later visits ask for a code.
 */
export function TwoFactorGate({ email, isSetUp }: { email: string; isSetUp: boolean }) {
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const start = () =>
    attempt(async () => {
      const data = await post('/api/admin/two-factor/setup');
      setSetup({ secret: String(data.secret), qr: String(data.qr) });
    });

  const verify = (event: React.FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      const data = await post('/api/admin/two-factor/verify', { code });
      if (Array.isArray(data.backupCodes)) setBackupCodes(data.backupCodes.map(String));
      else openConsole();
    });
  };

  const errorLine = error && (
    <p role="alert" className="mt-4 text-sm text-red-400">
      {error}
    </p>
  );

  if (backupCodes) {
    return (
      <main className="mx-auto max-w-lg px-4 py-16">
        <h1 className="text-xl font-semibold text-white">Save your backup codes</h1>
        <p className="mt-3 text-sm text-neutral-400">
          If you lose your phone, each of these codes opens the console once. Keep them in a password manager or on
          paper. Koora won’t show them again.
        </p>
        <ul className="mt-6 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-neutral-800 bg-neutral-900 p-4 font-mono text-sm text-neutral-100">
          {backupCodes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className={PRIMARY} onClick={openConsole}>
            I’ve saved them, open the console
          </button>
          <button
            type="button"
            className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:bg-neutral-800"
            onClick={() =>
              void navigator.clipboard.writeText(backupCodes.join('\n')).then(
                () => setCopied(true),
                () => setError('Copying didn’t work. Select the codes and copy them yourself.'),
              )
            }
          >
            {copied ? 'Copied' : 'Copy codes'}
          </button>
        </div>
        {errorLine}
      </main>
    );
  }

  const asking = isSetUp || setup !== null;
  return (
    <main className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-xl font-semibold text-white">{isSetUp ? 'Enter your code' : 'Set up your authenticator app'}</h1>
      <p className="mt-3 text-sm text-neutral-400">
        {isSetUp
          ? 'Open your authenticator app and enter the six digits for Koora Console. A backup code works too.'
          : 'The Koora console asks for a code from an app on your phone as well as your sign-in. You can use Apple Passwords, Google Authenticator or 1Password.'}
      </p>

      {!asking && (
        <button type="button" className={`mt-6 ${PRIMARY}`} disabled={busy} onClick={() => void start()}>
          {busy ? 'Starting…' : 'Show the QR code'}
        </button>
      )}

      {setup && (
        <div className="mt-6">
          <p className="text-sm text-neutral-200">Scan this with your app, then enter the six digits it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- an inline data URL; there is nothing to optimise */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={208} height={208} className="mt-4 rounded-lg" />
          <p className="mt-4 text-sm text-neutral-400">Can’t scan it? Type this key into the app instead:</p>
          <p className="mt-1 break-all font-mono text-sm text-neutral-100">{setup.secret.match(/.{1,4}/g)?.join(' ')}</p>
        </div>
      )}

      {asking && (
        <form onSubmit={verify} className="mt-6 flex flex-wrap items-end gap-3">
          <label className="text-sm text-neutral-300">
            Code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="one-time-code"
              autoFocus
              required
              maxLength={20}
              className="mt-1 block w-44 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 font-mono text-base text-neutral-100"
            />
          </label>
          <button type="submit" className={PRIMARY} disabled={busy || !code.trim()}>
            {busy ? 'Checking…' : 'Continue'}
          </button>
        </form>
      )}
      {errorLine}

      <p className="mt-10 text-sm text-neutral-500">
        Signed in as {email}.{' '}
        <SignOutButton>
          <button type="button" className="underline hover:text-neutral-300">
            Sign out
          </button>
        </SignOutButton>
      </p>
    </main>
  );
}
