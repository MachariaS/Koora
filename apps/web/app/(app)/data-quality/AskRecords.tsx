'use client';

import { useState } from 'react';
import type { FoundRecords } from '@koora/analytics';

const EXAMPLES = ['Which records are missing hire dates?', 'Who has no email or no location?', 'Which people share an email?'];

/** Plain-language questions about which records have a problem (D3.4). */
export function AskRecords() {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FoundRecords | null>(null);

  async function ask(text: string) {
    if (!text.trim() || busy) return;
    setQuestion(text);
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/data-quality/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text }),
      });
      const data = (await res.json().catch(() => ({}))) as { result?: FoundRecords; error?: string };
      if (!res.ok || !data.result) throw new Error(data.error ?? 'Something went wrong.');
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h2 className="text-base font-semibold text-white">Ask about your data</h2>
      <p className="mt-1 text-xs text-neutral-400">AI reads your question and your field names, never your records. Koora finds the records itself.</p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          aria-label="Your question"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Which records are missing hire dates?"
          className="min-w-0 flex-1 rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-neutral-100 focus:border-teal-500 focus:outline-none"
        />
        <button type="submit" disabled={busy || !question.trim()} className="shrink-0 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50">
          {busy ? 'Looking…' : 'Ask'}
        </button>
      </form>
      {!result && !busy && (
        <div className="mt-2 flex flex-wrap gap-2">
          {EXAMPLES.map((e) => (
            <button key={e} onClick={() => void ask(e)} className="rounded-full border border-neutral-700 px-3 py-1 text-xs text-neutral-300 hover:border-neutral-600">
              {e}
            </button>
          ))}
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {result && (
        <div className="mt-4" aria-live="polite">
          <p className="text-sm text-neutral-100">
            {result.total === 0 ? 'No records found' : `${result.total.toLocaleString('en')} ${result.total === 1 ? 'record' : 'records'}`}
            <span className="text-neutral-400"> of {result.checked.toLocaleString('en')} checked</span>
          </p>
          <p className="text-xs text-neutral-500">Searched for: {result.understood}</p>
          {result.rows.length > 0 && (
            <ul className="mt-3 max-h-96 divide-y divide-neutral-800 overflow-y-auto border-t border-neutral-800">
              {result.rows.map((r) => (
                <li key={r.id} className="py-2">
                  <p className="text-sm text-neutral-100">{r.label}</p>
                  <p className="text-xs text-neutral-500">{r.detail}</p>
                </li>
              ))}
              {result.total > result.rows.length && (
                <li className="py-2 text-xs text-neutral-500">And {(result.total - result.rows.length).toLocaleString('en')} more.</li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
