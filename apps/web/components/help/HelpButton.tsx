'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

const INPUT = 'mt-1 block w-full rounded-md border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white';
const MAX_BYTES = 2 * 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * The Help button (O7): asks Koora Support a question from any page, with
 * the page's address and an optional screenshot.
 */
export function HelpButton() {
  const pathname = usePathname();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(pathname);

  useEffect(() => {
    if (!dialog.current?.open) setPage(pathname);
  }, [pathname]);

  function open() {
    setError(null);
    setPage(pathname);
    dialog.current?.showModal();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (file && file.size > MAX_BYTES) {
      setError('The screenshot must be 2 MB or smaller.');
      return;
    }
    setBusy(true);
    try {
      const screenshot = file ? await readAsDataUrl(file) : undefined;
      const res = await fetch('/api/support/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject, message, pagePath: page || undefined, screenshot }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? 'Your message could not be sent.');
        return;
      }
      dialog.current?.close();
      setSubject('');
      setMessage('');
      setFile(null);
      router.push(`/help/${body.thread.id}`);
    } catch {
      setError('Koora could not be reached. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-neutral-400 transition hover:bg-neutral-900/60 hover:text-neutral-200"
      >
        Help
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="help-title"
        className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-950 p-0 text-neutral-200 backdrop:bg-black/60"
      >
        <form onSubmit={submit} className="space-y-4 p-6">
          <div>
            <h2 id="help-title" className="text-lg font-semibold text-white">
              Ask Koora Support
            </h2>
            <p className="mt-1 text-sm text-neutral-400">
              We reply here and by email. Support cannot see your data unless an Owner or Admin gives access under
              Settings → Security.
            </p>
          </div>
          <label className="block text-sm">
            <span className="text-neutral-300">Subject</span>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} required className={INPUT} />
          </label>
          <label className="block text-sm">
            <span className="text-neutral-300">Message</span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} maxLength={5000} rows={5} required className={INPUT} />
          </label>
          <label className="block text-sm">
            <span className="text-neutral-300">Screenshot (optional, PNG, JPEG or WebP, up to 2 MB)</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="mt-1 block text-sm text-neutral-400"
            />
          </label>
          <p className="text-xs text-neutral-500">
            Sent with the page you are on: <code className="text-neutral-300">{page}</code>
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => router.push('/help')}
              className="mr-auto text-sm text-teal-300 underline-offset-2 hover:underline"
            >
              Your conversations
            </button>
            <button type="button" onClick={() => dialog.current?.close()} className="rounded-md px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-900">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || subject.trim().length < 3 || !message.trim()}
              className="rounded-md bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400 disabled:opacity-50"
            >
              {busy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
