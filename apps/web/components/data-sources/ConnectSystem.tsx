'use client';

import { useState } from 'react';
import { connectionOf, searchSystems, type SystemConnector } from '@koora/connectors/src/systems';
import { findTemplate, type HrTemplate } from '@koora/connectors/src/templates';

const INPUT = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder:text-neutral-500 focus:border-teal-500 focus:outline-none';
const PRIMARY = 'rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50';
const QUIET = 'rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-300 hover:border-teal-500 hover:text-teal-400';

interface Props {
  /** Opens the connector the system already has. */
  onConnector: (kind: SystemConnector | 'PUSH_API') => void;
  onConnected: () => void;
}

async function post(url: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    return json.error ?? 'Something went wrong. Try again.';
  } catch {
    return 'Koora could not be reached. Check your connection and try again.';
  }
}

/** Asks Koora Support for a system, and offers what works meanwhile. */
function RequestForm({ system, onConnector, onClose }: { system: string; onConnector: Props['onConnector']; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState('sending');
    const problem = await post('/api/support/threads', {
      subject: `Connect to ${system}`.slice(0, 150),
      message: `Please connect Koora to ${system}.${note.trim() ? `\n\n${note.trim()}` : ''}`,
      pagePath: '/data-sources',
    });
    setError(problem);
    setState(problem ? 'idle' : 'sent');
  }

  return (
    <div className="space-y-4 rounded-2xl bg-neutral-900 p-5 ring-1 ring-teal-500/30">
      {state === 'sent' ? (
        <p role="status" className="text-sm text-neutral-200">Request sent. We will answer under Help when we know more about {system}.</p>
      ) : (
        <form onSubmit={send} className="space-y-3">
          <p className="text-sm text-neutral-200">Koora does not connect to {system} yet. Ask for it and Koora Support will reply under Help.</p>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Anything we should know? (optional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="For example, which data you need. Do not include keys or passwords." className={INPUT} />
          </label>
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={state === 'sending'} className={PRIMARY}>{state === 'sending' ? 'Sending…' : 'Request this system'}</button>
            <button type="button" onClick={onClose} className={QUIET}>Cancel</button>
          </div>
        </form>
      )}
      <div className="border-t border-neutral-800 pt-3">
        <p className="mb-2 text-xs text-neutral-400">Meanwhile, you can still bring its data in:</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onConnector('CSV')} className={QUIET}>Upload a spreadsheet</button>
          <button type="button" onClick={() => onConnector('PUSH_API')} className={QUIET}>Have it send data to Koora</button>
        </div>
      </div>
    </div>
  );
}

/** Keys for a system with a ready-made template; everything else is known. */
function TemplateForm({ template, onConnected, onClose }: { template: HrTemplate; onConnected: () => void; onClose: () => void }) {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const problem = await post('/api/connectors/template/connect', { template: template.id, keys });
    setBusy(false);
    setError(problem);
    if (!problem) onConnected();
  }

  return (
    <form onSubmit={connect} className="space-y-3 rounded-2xl bg-neutral-900 p-5 ring-1 ring-teal-500/30">
      <p className="text-sm font-semibold text-white">Connect {template.name}</p>
      <p className="text-xs text-neutral-400">{template.help} Koora reads names, jobs, departments and dates only: never pay, bank, identity, health or religion details.</p>
      {template.keys.map((k) => (
        <label key={k.id} className="block space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">{k.label}</span>
          <input type="password" autoComplete="off" required value={keys[k.id] ?? ''} onChange={(e) => setKeys({ ...keys, [k.id]: e.target.value })} className={INPUT} />
        </label>
      ))}
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={PRIMARY}>{busy ? 'Connecting…' : 'Connect'}</button>
        <button type="button" onClick={onClose} className={QUIET}>Cancel</button>
      </div>
    </form>
  );
}

/** "Connect your HR system" (F12): one search for every system, with a way to connect or to ask for it. */
export function ConnectSystem({ onConnector, onConnected }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<{ request: string } | { template: HrTemplate } | null>(null);
  const found = searchSystems(query);
  const typed = query.trim().slice(0, 80);

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(null);
        }}
        placeholder="Search for your system, such as BambooHR or Workday"
        aria-label="Search for your HR system"
        className={INPUT}
      />
      {open && 'request' in open && <RequestForm key={open.request} system={open.request} onConnector={onConnector} onClose={() => setOpen(null)} />}
      {open && 'template' in open && <TemplateForm key={open.template.id} template={open.template} onConnected={() => { setOpen(null); onConnected(); }} onClose={() => setOpen(null)} />}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {found.map((s) => {
          const way = connectionOf(s);
          return (
            <li key={s.name}>
              <button
                type="button"
                onClick={() => {
                  if (way.type === 'connector') onConnector(way.kind);
                  else if (way.type === 'template') setOpen({ template: findTemplate(way.id)! });
                  else setOpen({ request: s.name });
                }}
                className="flex w-full items-center justify-between gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-left ring-1 ring-neutral-800 transition hover:ring-teal-500/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              >
                <span className="min-w-0 truncate text-sm text-white">{s.name}</span>
                <span className={`shrink-0 text-xs font-medium ${way.type === 'request' ? 'text-neutral-500' : 'text-teal-400'}`}>{way.type === 'request' ? 'Request' : 'Connect'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {typed && found.length === 0 && !open && (
        <button type="button" onClick={() => setOpen({ request: typed })} className={QUIET}>Request “{typed}”</button>
      )}
    </div>
  );
}
