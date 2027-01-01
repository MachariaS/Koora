'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ReportRunView, ReportSection } from '@koora/agent';
import { call, FIELD, message, PRIMARY, Recipients, SECONDARY, type Member } from './shared';

const SECTIONS: Record<ReportSection, string> = { trend: 'Trend', departments: 'By department', mix: 'Location and employment type', stages: 'Candidates by stage', roles: 'Open roles' };
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** Review a draft: edit its words, hide sections, choose who gets it, then approve and send. */
export function RunReview({ run, members }: { run: ReportRunView; members: Member[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [summary, setSummary] = useState(run.commentary.summary);
  const [notes, setNotes] = useState(run.commentary.notes);
  const [hidden, setHidden] = useState(run.hiddenSections);
  const [recipients, setRecipients] = useState(run.recipients.map((r) => r.email));
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<'send' | 'refresh' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each report has sections of its own, and a note for each of them.
  const sections = (Object.keys(SECTIONS) as ReportSection[]).filter((s) => run.commentary.notes[s] !== undefined);

  const dirty =
    summary !== run.commentary.summary ||
    sections.some((s) => notes[s] !== run.commentary.notes[s] || hidden.includes(s) !== run.hiddenSections.includes(s)) ||
    recipients.join() !== run.recipients.map((r) => r.email).join();
  const outside = recipients.filter((r) => !members.some((m) => m.email.toLowerCase() === r)).length;

  async function act(name: string, work: () => Promise<unknown>, leave = false) {
    setBusy(name);
    setError(null);
    try {
      await work();
      setAsking(null);
      if (leave) router.push('/reports');
      startTransition(() => router.refresh());
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(null);
    }
  }
  const url = `/api/reports/runs/${run.id}`;
  const { revision } = run;

  return (
    <section className="space-y-5 rounded-2xl border border-teal-500/30 bg-neutral-900/70 p-5 print:hidden">
      <div>
        <h2 className="text-sm font-semibold text-neutral-100">Review before sending</h2>
        <p className="mt-0.5 text-xs text-neutral-400">
          {run.commentary.source === 'ai'
            ? 'AI drafted this commentary. Koora checked that every number in it is in the report, but read it through: only you can tell if the wording is right.'
            : 'This commentary was written from the numbers, without AI. Add what the numbers cannot say, such as why something changed.'}
        </p>
      </div>
      <label className="block text-xs font-medium text-neutral-300">
        Summary
        <textarea value={summary} maxLength={2000} rows={4} onChange={(e) => setSummary(e.target.value)} className={`${FIELD} mt-2 block w-full py-2 leading-relaxed`} />
      </label>
      {sections.map((s) => (
        <div key={s}>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={`note-${s}`} className="text-xs font-medium text-neutral-300">{SECTIONS[s]}</label>
            <label className="flex items-center gap-2 text-xs text-neutral-400">
              <input type="checkbox" checked={!hidden.includes(s)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== s) : [...hidden, s])} className="accent-teal-500" />
              Include this section
            </label>
          </div>
          {!hidden.includes(s) && (
            <textarea id={`note-${s}`} value={notes[s]} maxLength={1000} rows={2} onChange={(e) => setNotes({ ...notes, [s]: e.target.value })} className={`${FIELD} mt-2 block w-full py-2 leading-relaxed`} />
          )}
        </div>
      ))}
      <Recipients value={recipients} members={members} onChange={setRecipients} />

      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {asking ? (
        <div role="alertdialog" aria-label="Confirm" className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-700 bg-neutral-950/60 p-4">
          <p className="flex-1 text-sm text-neutral-200">
            {asking === 'send' && `Email this report to ${people(recipients.length)} now${outside ? `, ${outside} of them outside your organisation` : ''}? It cannot be unsent.`}
            {asking === 'refresh' && 'Work the figures out again from today’s data? The commentary is written again too, so your edits to it are lost.'}
            {asking === 'delete' && 'Delete this draft? You can prepare it again later.'}
          </p>
          {asking === 'send' && <button type="button" disabled={!!busy} onClick={() => act('send', () => call(`${url}/send`, 'POST', { revision }))} className={PRIMARY}>{busy ? 'Sending…' : 'Approve and send'}</button>}
          {asking === 'refresh' && <button type="button" disabled={!!busy} onClick={() => act('refresh', () => call(`${url}/refresh`, 'POST', { revision }))} className={PRIMARY}>{busy ? 'Updating…' : 'Update figures'}</button>}
          {asking === 'delete' && <button type="button" disabled={!!busy} onClick={() => act('delete', () => call(url, 'DELETE'), true)} className={PRIMARY}>{busy ? 'Deleting…' : 'Delete draft'}</button>}
          <button type="button" disabled={!!busy} onClick={() => setAsking(null)} className={SECONDARY}>Cancel</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {dirty ? (
            <button type="button" disabled={!!busy} onClick={() => act('save', () => call(url, 'PATCH', { revision, summary, notes, hiddenSections: hidden, recipients }))} className={PRIMARY}>{busy === 'save' ? 'Saving…' : 'Save changes'}</button>
          ) : (
            <button type="button" disabled={recipients.length === 0} onClick={() => setAsking('send')} className={PRIMARY}>Approve and send…</button>
          )}
          <button type="button" disabled={!!busy} onClick={() => setAsking('refresh')} className={SECONDARY}>Update figures…</button>
          <button type="button" disabled={!!busy} onClick={() => setAsking('delete')} className={SECONDARY}>Delete draft…</button>
          <span className="text-xs text-neutral-500">{dirty ? 'Save before you approve.' : recipients.length === 0 ? 'Add someone to send it to.' : ''}</span>
        </div>
      )}
    </section>
  );
}

/** What happened to an approved report, with a way to try again. */
export function RunDelivery({ run, waiting }: { run: ReportRunView; waiting: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act(path: 'send' | 'reopen') {
    setBusy(true);
    setError(null);
    try {
      await call(`/api/reports/runs/${run.id}/${path}`, 'POST', { revision: run.revision });
      router.refresh();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5 print:hidden">
      <p className="flex-1 text-sm text-neutral-200">{run.lastStatus ?? 'Sending. This usually takes a minute; reload to see the result.'}</p>
      {!run.lastStatus && <button type="button" onClick={() => router.refresh()} className={SECONDARY}>Reload</button>}
      {waiting > 0 && <button type="button" disabled={busy} onClick={() => act('send')} className={SECONDARY}>{busy ? 'Trying…' : 'Try again'}</button>}
      {run.status === 'APPROVED' && run.lastStatus && run.deliveredTo.length === 0 && <button type="button" disabled={busy} onClick={() => act('reopen')} className={SECONDARY}>Edit again</button>}
      {error && <p role="alert" className="w-full text-sm text-red-300">{error}</p>}
    </section>
  );
}
