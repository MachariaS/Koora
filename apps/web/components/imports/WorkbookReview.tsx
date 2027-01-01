'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ReadyCards } from '@/components/cards/ReadyCards';
import type { TabState, WorkbookTabView } from '@/lib/workbooks';

const KINDS = [
  { value: 'people', label: 'People' },
  { value: 'jobs', label: 'Jobs' },
  { value: 'applications', label: 'Applications' },
  { value: 'offers', label: 'Offers' },
  { value: 'dataset', label: 'Other data' },
  { value: 'skip', label: 'Leave out' },
] as const;

const STATE: Record<TabState, { label: string; tone: string }> = {
  reading: { label: 'Reading', tone: 'bg-sky-500/15 text-sky-400 ring-sky-500/30' },
  unread: { label: 'Could not be read', tone: 'bg-red-500/15 text-red-400 ring-red-500/30' },
  ready: { label: 'Ready', tone: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30' },
  skipped: { label: 'Left out', tone: 'bg-neutral-500/15 text-neutral-400 ring-neutral-500/30' },
  waiting: { label: 'Waiting', tone: 'bg-neutral-500/15 text-neutral-300 ring-neutral-500/30' },
  importing: { label: 'Importing', tone: 'bg-sky-500/15 text-sky-400 ring-sky-500/30' },
  done: { label: 'Imported', tone: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30' },
  failed: { label: 'Failed', tone: 'bg-red-500/15 text-red-400 ring-red-500/30' },
};
const DECIDE = { label: 'Needs a decision', tone: 'bg-amber-500/15 text-amber-400 ring-amber-500/30' };

const BUSY: readonly TabState[] = ['reading', 'waiting', 'importing'];
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

interface Props {
  workbookId: string;
  initial: WorkbookTabView[];
  canImport: boolean;
}

/** The chosen tabs of a workbook: what each holds, what needs a decision, and one button to import them all (F4). */
export function WorkbookReview({ workbookId, initial, canImport }: Props) {
  const [tabs, setTabs] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const url = `/api/imports/workbook/${workbookId}`;

  const busy = tabs.some((t) => BUSY.includes(t.state));
  useEffect(() => {
    // Only Owners and Admins can read this, so nobody else keeps asking.
    if (!busy || !canImport) return;
    let live = true;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(url);
        if (live && res.ok) setTabs(((await res.json()) as { tabs: WorkbookTabView[] }).tabs);
      } catch {
        // A network blip: the next try shows where things stand.
      }
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [busy, canImport, url]);

  /** Sends one change and shows the workbook as it then stands. */
  async function send(target: string, method: 'PATCH' | 'POST', body?: object) {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(target, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      const data = (await res.json().catch(() => ({}))) as { error?: string; warning?: string; tabs?: unknown };
      if (!res.ok) setMessage(data.error ?? 'That did not work. Try again.');
      else if (data.warning) setMessage(data.warning);
      if (Array.isArray(data.tabs)) setTabs(data.tabs as WorkbookTabView[]);
      else {
        const now = await fetch(url);
        if (now.ok) setTabs(((await now.json()) as { tabs: WorkbookTabView[] }).tabs);
      }
    } catch {
      setMessage('Koora could not be reached. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  const of = (...states: TabState[]) => tabs.filter((t) => states.includes(t.state));
  const undecided = tabs.filter((t) => t.decision).length;
  const ready = of('ready').length;
  const failed = of('failed').length;
  const done = of('done').length;
  const moving = of('waiting', 'importing').length;
  const links = tabs.flatMap((t) => t.links.map((l) => ({ ...l, from: t })));
  const rows = of('ready', 'failed').reduce((sum, t) => sum + (t.rows ?? 0), 0);

  const status = of('reading').length
    ? `Reading the tabs: ${tabs.length - of('reading').length} of ${tabs.length} done.`
    : moving
      ? `Importing: ${done + failed} of ${done + failed + moving} finished.`
      : undecided
        ? `${count(undecided, 'tab needs', 'tabs need')} a decision before you can import.`
        : ready + failed
          ? `${count(ready + failed, 'tab')} to import, ${count(rows, 'row')}.`
          : done
            ? `${count(done, 'tab')} imported, ${count(of('done').reduce((sum, t) => sum + (t.rowsImported ?? 0), 0), 'row')}.`
            : 'No tab is set to be imported.';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-900 px-4 py-3 ring-1 ring-neutral-800">
        <p role="status" className="text-sm text-neutral-200">
          {status}
        </p>
        {canImport ? (
          <div className="flex flex-wrap gap-2">
            {done > 0 && !busy && (
              <button
                type="button"
                disabled={saving || undecided > 0}
                onClick={() => void send(url, 'POST', { again: true })}
                className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-200 hover:border-neutral-500 disabled:opacity-50"
              >
                Import everything again
              </button>
            )}
            {(ready + failed > 0 || busy) && (
              <button
                type="button"
                disabled={saving || busy || undecided > 0}
                onClick={() => void send(url, 'POST')}
                className="rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
              >
                {moving ? 'Importing…' : failed && !ready ? 'Try the failed tabs again' : done ? 'Import the rest' : 'Import all'}
              </button>
            )}
            {done > 0 && !busy && ready + failed === 0 && (
              <Link href="/dashboard" className="rounded-lg bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-500">
                Go to the dashboard
              </Link>
            )}
          </div>
        ) : (
          <p className="text-xs text-neutral-500">An Owner or Admin can import these.</p>
        )}
      </div>

      {message && (
        <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-300 ring-1 ring-red-500/30">
          {message}
        </p>
      )}

      {canImport && !busy && done > 0 && <ReadyCards only={tabs.flatMap((t) => t.datasetId ?? [])} />}

      <ul className="space-y-2">
        {tabs.map((tab) => {
          const badge = tab.decision ? DECIDE : STATE[tab.state];
          const open = tab.state === 'ready' || tab.state === 'skipped';
          return (
            <li key={tab.importRunId} className="rounded-xl bg-neutral-900 p-4 ring-1 ring-neutral-800">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate text-sm font-medium text-white" title={tab.title}>
                    {tab.title}
                  </p>
                  <p className="text-xs tabular-nums text-neutral-500">
                    {tab.state === 'done'
                      ? `${(tab.rowsImported ?? 0).toLocaleString('en-GB')} of ${count(tab.rows ?? 0, 'row')} imported`
                      : tab.rows === null
                        ? 'Counting rows…'
                        : count(tab.rows, 'row')}
                  </p>
                </div>
                <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${badge.tone}`}>{badge.label}</span>
                {open && canImport ? (
                  <select
                    aria-label={`What ${tab.title} holds`}
                    value={tab.state === 'skipped' ? 'skip' : tab.as}
                    disabled={saving}
                    onChange={(e) => void send(url, 'PATCH', { importRunId: tab.importRunId, as: e.target.value })}
                    className="rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-200 disabled:opacity-50"
                  >
                    {KINDS.map((k) => (
                      <option key={k.value} value={k.value}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  tab.state !== 'reading' &&
                  tab.state !== 'unread' && <span className="text-xs text-neutral-400">{KINDS.find((k) => k.value === tab.as)?.label}</span>
                )}
                {canImport && tab.state === 'ready' && (
                  <Link href={`/imports/${tab.importRunId}/map`} className="text-xs text-teal-400 hover:text-teal-300">
                    {tab.decision ? 'Set up' : 'Change setup'}
                  </Link>
                )}
                {canImport && tab.state === 'unread' && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void send(`/api/imports/${tab.importRunId}/restart`, 'POST')}
                    className="text-xs text-teal-400 hover:text-teal-300 disabled:opacity-50"
                  >
                    Read it again
                  </button>
                )}
                {(tab.state === 'done' || tab.state === 'failed') && (
                  <Link href={`/imports/${tab.importRunId}`} className="text-xs text-teal-400 hover:text-teal-300">
                    Details
                  </Link>
                )}
              </div>
              {tab.decision && <p className="mt-2 text-xs text-amber-300">{tab.decision}</p>}
              {tab.error && (
                <p className="mt-2 text-xs text-red-300">
                  {tab.state === 'done' && `${count(tab.rowsFailed, 'row')} could not be imported. `}
                  {tab.error}
                </p>
              )}
              {tab.notes.map((n) => (
                <p key={n} className="mt-2 text-xs text-neutral-400">
                  {n}
                </p>
              ))}
            </li>
          );
        })}
      </ul>

      {links.length > 0 && (
        <section className="rounded-xl bg-neutral-900 p-4 ring-1 ring-neutral-800">
          <h2 className="text-sm font-semibold text-white">Links between tabs</h2>
          <p className="mt-1 text-xs text-neutral-400">
            Found by comparing the tabs with each other. A link lets one card use columns from both. Koora makes them once both tabs are in.
          </p>
          <ul className="mt-3 space-y-2">
            {links.map((l) => (
              <li key={`${l.from.importRunId}|${l.column}|${l.toRun}`}>
                <label className="flex items-start gap-3 text-sm text-neutral-200">
                  <input
                    type="checkbox"
                    checked={l.on}
                    disabled={saving || !canImport || l.from.state !== 'ready'}
                    onChange={(e) =>
                      void send(url, 'PATCH', { importRunId: l.from.importRunId, link: { column: l.column, toRun: l.toRun }, on: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-teal-500"
                  />
                  <span className="min-w-0">
                    {l.from.title} <span className="text-neutral-500">({l.column})</span> → {l.toTitle}{' '}
                    <span className="text-neutral-500">({l.toColumn})</span>
                    <span className="block text-xs text-neutral-500">{l.matchPercent}% of rows match</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
