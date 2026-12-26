'use client';

import { useState } from 'react';

const inputCls =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-teal-500 focus:outline-none';

interface Issued {
  url: string;
  key: string;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-neutral-400">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-200" title={value}>
          {value}
        </code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="shrink-0 rounded-lg border border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-300 transition hover:border-teal-500 hover:text-teal-400"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function IssuedKey({ issued, onClose }: { issued: Issued; onClose: () => void }) {
  const example = `curl -X POST ${issued.url} \\
  -H "Authorization: Bearer <key>" \\
  -H "Content-Type: application/json" \\
  -d '{"rows": [{"name": "Ama Owusu", "department": "Sales"}]}'`;
  return (
    <div className="space-y-4">
      <CopyRow label="Address" value={issued.url} />
      <CopyRow label="Key" value={issued.key} />
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-200 ring-1 ring-amber-500/30">
        Copy the key now: Koora keeps only a fingerprint of it and cannot show it again. If it is lost, make a new one.
      </p>
      <div className="space-y-1.5">
        <span className="text-xs font-medium text-neutral-400">How to send rows</span>
        <pre className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-950 p-3 font-mono text-[11px] leading-relaxed text-neutral-300">{example}</pre>
        <ul className="list-disc space-y-1 pl-4 text-xs text-neutral-500">
          <li>Send every row each time, as JSON: a push replaces the one before.</li>
          <li>After the first push, map its columns in Koora. Later pushes are imported as mapped.</li>
          <li>Up to 50,000 rows and 4 MB a push, at least 10 seconds apart.</li>
        </ul>
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-500"
        >
          Done
        </button>
      </div>
    </div>
  );
}

/**
 * Makes a push API source, or a new key for one (D1.3): an address and a key
 * that the organisation's own systems send rows to.
 */
export function PushApiModal({
  source,
  onClose,
  onIssued,
}: {
  /** Set to make a new key for this source instead of a new source. */
  source?: { id: string; name: string };
  onClose: () => void;
  onIssued?: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);

  if (issued) return <IssuedKey issued={issued} onClose={onClose} />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = source
        ? await fetch(`/api/connectors/push-api/${source.id}/key`, { method: 'POST' })
        : await fetch('/api/connectors/push-api/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
          });
      const body = (await res.json().catch(() => ({}))) as Partial<Issued> & { error?: string };
      if (!res.ok || !body.url || !body.key) {
        setError(body.error ?? 'Koora could not make the key. Try again.');
        return;
      }
      setIssued({ url: body.url, key: body.key });
      onIssued?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {source ? (
        <p className="text-sm text-neutral-300">
          Make a new key for <span className="font-medium text-white">{source.name}</span>? The current key stops working at once, so
          update every system that pushes with it.
        </p>
      ) : (
        <>
          <p className="text-sm text-neutral-400">
            Your own systems, or tools such as Zapier and Make, send rows to an address Koora gives you. Use it when Koora cannot read
            the data itself.
          </p>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Payroll export"
              maxLength={120}
              required
              autoFocus
              className={inputCls}
            />
          </label>
        </>
      )}
      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300 ring-1 ring-red-500/30">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-neutral-400 hover:text-white">
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || (!source && !name.trim())}
          className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-500 disabled:opacity-50"
        >
          {busy ? 'Making the key…' : source ? 'Make a new key' : 'Make the address and key'}
        </button>
      </div>
    </form>
  );
}
