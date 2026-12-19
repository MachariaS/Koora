'use client';

import { useCallback, useEffect, useState } from 'react';
import type { DatasetLinkView, LinkCheck, LinkEnd } from '@koora/analytics';
import { send } from '@/components/calculated/api';
import { DatasetLinkDiagram } from './DatasetLinkDiagram';

const BUTTON = 'shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50';
const SELECT = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-2 py-1.5 text-sm text-white focus:border-teal-500 focus:outline-none disabled:opacity-50';

interface JoinDataset {
  entity: string;
  label: string;
  fields: Array<{ key: string; label: string }>;
}

const endName = (end: LinkEnd | null) => (end ? `${end.dataset} ${end.label}` : 'Removed field');

function matchLine(c: LinkCheck): string {
  const rest = [
    c.blank ? `${c.blank.toLocaleString()} ${c.blank === 1 ? 'has' : 'have'} no ${c.from.label}` : '',
    c.repeated ? `${c.repeated.toLocaleString()} ${c.to.label} ${c.repeated === 1 ? 'value is' : 'values are'} repeated` : '',
  ].filter(Boolean);
  return `${c.matchPercent}% of ${c.from.dataset} records match (${c.matched.toLocaleString()} of ${c.rows.toLocaleString()})${rest.length ? `; ${rest.join(', ')}` : ''}.`;
}

/** Links between datasets (D1.4): which field of one matches which field of another. */
export function DatasetLinksSection({ onError }: { onError: (message: string | null) => void }) {
  const [links, setLinks] = useState<DatasetLinkView[] | null>(null);
  const [datasets, setDatasets] = useState<JoinDataset[]>([]);
  const [suggestions, setSuggestions] = useState<LinkCheck[]>([]);
  const [removed, setRemoved] = useState<DatasetLinkView | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await send<{ links: DatasetLinkView[]; datasets: JoinDataset[] }>('/api/dataset-links', 'GET');
      setLinks(data.links);
      setDatasets(data.datasets);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not load links.');
      return;
    }
    // Only an offer, so the section works without it.
    await send<{ suggestions: LinkCheck[] }>('/api/dataset-links/suggestions', 'GET').then(
      (d) => setSuggestions(d.suggestions),
      () => setSuggestions([]),
    );
  }, [onError]);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(work: () => Promise<unknown>, undo: DatasetLinkView | null = null) {
    setBusy(true);
    onError(null);
    try {
      await work();
      setRemoved(undo);
      setAdding(false);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  const save = (a: string, b: string) => change(() => send('/api/dataset-links', 'POST', { a, b }));

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Links between datasets</h2>
          <p className="text-sm text-neutral-400">
            Match a field in one dataset with a field in another, such as a staff email with an employee&apos;s email. Cards can then use fields from both.
          </p>
        </div>
        {!adding && <button className={BUTTON} disabled={links === null} onClick={() => setAdding(true)}>New link</button>}
      </div>

      {removed && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs text-neutral-300">
          <span>Link removed. Cards that use its fields show an error until it is back.</span>
          <button className={BUTTON} disabled={busy} onClick={() => void change(() => send(`/api/dataset-links/${removed.id}`, 'PATCH', { restore: true }))}>Undo</button>
        </div>
      )}

      {adding && <NewLink datasets={datasets} busy={busy} onSave={(a, b) => void save(a, b)} onCancel={() => setAdding(false)} />}

      {links && <DatasetLinkDiagram links={links} />}

      {links === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : links.length === 0 ? (
        <p className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm text-neutral-500">None yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 bg-neutral-900/60">
          {links.map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0 space-y-1">
                <p className="break-words text-sm text-neutral-100">{endName(l.from)} = {endName(l.to)}</p>
                {l.check && <p className="text-xs text-neutral-400">{matchLine(l.check)}</p>}
                {l.problem && <p className="text-xs text-amber-400">{l.problem}</p>}
              </div>
              <button className={BUTTON} disabled={busy} aria-label={`Remove the link between ${endName(l.from)} and ${endName(l.to)}`} onClick={() => void change(() => send(`/api/dataset-links/${l.id}`, 'DELETE'), l)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {suggestions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-medium text-neutral-200">Suggested links</h3>
          <ul className="divide-y divide-neutral-800 rounded-xl border border-dashed border-neutral-700">
            {suggestions.map((s) => (
              <li key={`${s.from.key}|${s.to.key}`} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0 space-y-1">
                  <p className="break-words text-sm text-neutral-100">{endName(s.from)} = {endName(s.to)}</p>
                  <p className="text-xs text-neutral-400">{matchLine(s)}</p>
                </div>
                <button className={BUTTON} disabled={busy} aria-label={`Link ${endName(s.from)} and ${endName(s.to)}`} onClick={() => void save(s.from.key, s.to.key)}>Link</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

interface NewLinkProps {
  datasets: JoinDataset[];
  busy: boolean;
  onSave: (a: string, b: string) => void;
  onCancel: () => void;
}

/** Two fields to match. How well they match is shown before the link can be saved. */
export function NewLink({ datasets, busy, onSave, onCancel }: NewLinkProps) {
  const [ends, setEnds] = useState([{ entity: '', key: '' }, { entity: '', key: '' }]);
  const [result, setResult] = useState<{ check?: LinkCheck; problem?: string } | null>(null);
  const [a, b] = [ends[0]!.key, ends[1]!.key];

  useEffect(() => {
    setResult(null);
    if (!a || !b) return;
    let current = true;
    send<{ check: LinkCheck }>('/api/dataset-links/check', 'POST', { a, b }).then(
      ({ check }) => current && setResult({ check }),
      (err: Error) => current && setResult({ problem: err.message }),
    );
    return () => {
      current = false;
    };
  }, [a, b]);

  const pick = (i: number, next: { entity: string; key: string }) => setEnds((all) => all.map((end, n) => (n === i ? next : end)));

  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {ends.map((end, i) => {
          const name = i === 0 ? 'First' : 'Second';
          return (
            <div key={name} className="space-y-2">
              <label className="block space-y-1">
                <span className="text-xs text-neutral-400">{name} dataset</span>
                <select className={SELECT} value={end.entity} onChange={(e) => pick(i, { entity: e.target.value, key: '' })}>
                  <option value="">Choose a dataset</option>
                  {datasets.map((d) => <option key={d.entity} value={d.entity}>{d.label}</option>)}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-neutral-400">Field to match</span>
                <select className={SELECT} value={end.key} disabled={!end.entity} onChange={(e) => pick(i, { ...end, key: e.target.value })}>
                  <option value="">Choose a field</option>
                  {datasets.find((d) => d.entity === end.entity)?.fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </label>
            </div>
          );
        })}
      </div>
      <p role="status" className={`text-xs ${result?.problem ? 'text-amber-400' : 'text-neutral-300'}`}>
        {result?.problem ?? (result?.check ? `${matchLine(result.check)} Each ${result.check.from.dataset} record gets the fields of its ${result.check.to.dataset} record.` : a && b ? 'Checking how well they match…' : 'Choose a field on each side to see how well they match.')}
      </p>
      <div className="flex justify-end gap-2">
        <button className={BUTTON} onClick={onCancel}>Cancel</button>
        <button
          className="rounded-lg bg-teal-600 px-3 py-1 text-xs font-medium text-white hover:bg-teal-500 disabled:opacity-50"
          disabled={busy || !result?.check}
          onClick={() => onSave(a, b)}
        >
          Save link
        </button>
      </div>
    </div>
  );
}
