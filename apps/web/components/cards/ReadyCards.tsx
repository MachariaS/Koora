'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import type { DatasetPurposeView, PurposeSetup } from '@koora/analytics';
import { MIN_GROUP_SIZE } from '@koora/analytics/src/flow';
import {
  DATASET_PURPOSES,
  OTHER_PURPOSE,
  PURPOSE_NAMES,
  PURPOSE_ROLES,
  guessRoles,
  isDatasetPurpose,
  usualChoices,
  type DatasetPurpose,
  type DatasetRoles,
  type RoleKey,
} from '@koora/db/src/purpose';
import type { CardSetResult } from '@/lib/cardSets';
import { sessionFetch } from '@/lib/sessionFetch';
import { filtersToQuery, presetToRange } from '@/lib/widgets/query';
import { LeftOutList } from './LeftOutList';

const FIELD = 'w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none disabled:opacity-50';
const NO_ANSWER = 'Koora could not be reached. Check your connection and try again.';

async function call<T>(url: string, body?: object): Promise<{ data: T } | { error: string }> {
  try {
    const res = await sessionFetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return res.ok ? { data } : { error: data.error ?? 'That did not work. Try again.' };
  } catch {
    return { error: NO_ANSWER };
  }
}

const openFor12Months = (layout: string) => {
  const params = filtersToQuery({ preset: '12m', departments: [], ...presetToRange('12m') });
  params.set('layout', layout);
  return params.toString();
};

const rowsOf = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'row' : 'rows'}`;

interface Props {
  /** Only these datasets, as after an import. Without it, all of them, with a way to pick one Koora did not recognise. */
  only?: readonly string[];
}

/**
 * Ready-made dashboards for datasets of reviews, pay and leave (F5). Someone
 * checks which column is which first. Shows nothing when there is nothing to
 * offer. For Owners and Admins: nobody else can read what it asks for.
 */
export function ReadyCards({ only }: Props) {
  const [datasets, setDatasets] = useState<DatasetPurposeView[]>([]);
  const [open, setOpen] = useState<PurposeSetup | null>(null);
  const [made, setMade] = useState<{ id: string; result: CardSetResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const wanted = only?.join(',');

  const load = useCallback(async () => {
    const answer = await call<{ datasets: DatasetPurposeView[] }>('/api/card-sets');
    // Nothing else on the page depends on this, so a failure only leaves it out.
    if ('data' in answer) setDatasets(answer.data.datasets);
  }, []);
  useEffect(() => void load(), [load, wanted]);

  async function choose(id: string) {
    setLoading(id);
    setError(null);
    setMade(null);
    const answer = await call<{ setup: PurposeSetup }>(`/api/card-sets?dataset=${encodeURIComponent(id)}`);
    if ('data' in answer) setOpen(answer.data.setup);
    else setError(answer.error);
    setLoading(null);
  }

  const shown = datasets.filter((d) => (only ? only.includes(d.id) : true) && (d.purpose || d.id === open?.id));
  const unknown = only ? [] : datasets.filter((d) => !d.purpose && d.id !== open?.id);
  if (!shown.length && !unknown.length) return null;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-white">Ready-made cards</h2>
        <p className="mt-1 text-sm text-neutral-400">
          Koora can make a dashboard from performance reviews, pay and leave. Check which column is which first.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-300 ring-1 ring-red-500/30">
          {error}
        </p>
      )}

      {shown.length > 0 && (
        <ul className="space-y-3">
          {shown.map((d) => (
            <li key={d.id} className="rounded-2xl bg-neutral-900 p-5 ring-1 ring-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{d.name}</p>
                  <p className="text-xs text-neutral-500">
                    {rowsOf(d.rows)}
                    {d.purpose && ` · ${d.confirmed ? '' : 'looks like '}${PURPOSE_NAMES[d.purpose].toLowerCase()}`}
                  </p>
                </div>
                {open?.id !== d.id && (
                  <button
                    type="button"
                    disabled={loading !== null}
                    onClick={() => void choose(d.id)}
                    className={
                      d.confirmed
                        ? 'rounded-full border border-neutral-700 px-4 py-1.5 text-xs text-neutral-200 hover:border-neutral-500 disabled:opacity-50'
                        : 'rounded-full bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50'
                    }
                  >
                    {loading === d.id ? 'Opening…' : d.confirmed ? 'Change or make again' : 'Check and make cards'}
                  </button>
                )}
              </div>
              {open?.id === d.id && (
                <SetupForm
                  key={d.id}
                  setup={open}
                  onClose={() => setOpen(null)}
                  onSaved={(result) => {
                    setOpen(null);
                    setMade(result && { id: d.id, result });
                    void load();
                  }}
                />
              )}
              {made?.id === d.id && <Made result={made.result} />}
            </li>
          ))}
        </ul>
      )}

      {unknown.length > 0 && (
        <label className="flex flex-wrap items-center gap-3 text-sm text-neutral-400">
          {shown.length > 0 ? 'Is another dataset one of these?' : 'Is one of your datasets one of these?'}
          <select
            value=""
            disabled={loading !== null}
            onChange={(e) => void choose(e.target.value)}
            className="max-w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-200 disabled:opacity-50"
          >
            <option value="" disabled>
              Choose a dataset
            </option>
            {unknown.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}

/** What was made, and what it means for who sees what. */
function Made({ result: { dashboard, leftOut, closed, people } }: { result: CardSetResult }) {
  return (
    <div role="status" className="mt-4 space-y-2 border-t border-neutral-800 pt-4 text-sm text-neutral-300">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-medium text-white">{dashboard ? `${dashboard.name} is ready.` : 'Saved.'}</p>
        {dashboard && (
          // A year of pay changes and leave says more than the usual 90 days.
          <Link href={`/dashboard?${openFor12Months(dashboard.id)}`} className="rounded-full bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-500">
            Open the dashboard
          </Link>
        )}
      </div>
      {closed.length > 0 && <p>Only Owners and Admins can see {closed.join(', ')} from now on. An Owner or Admin can change that in Settings.</p>}
      {people.state === 'made' && (
        <p>
          These people are now matched with your employee list by {people.by}: {people.matchPercent}% of rows match.
        </p>
      )}
      {people.state === 'none' && <p className="text-amber-300">{people.reason} You can link them yourself in Settings.</p>}
      {leftOut.length > 0 && (
        <div className="text-xs text-neutral-400">
          <p className="font-medium text-neutral-300">Left out for now</p>
          <LeftOutList cards={leftOut} />
        </div>
      )}
    </div>
  );
}

function Labelled({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-neutral-300">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

interface FormProps {
  setup: PurposeSetup;
  onClose: () => void;
  onSaved: (result: CardSetResult | null) => void;
}

function SetupForm({ setup, onClose, onSaved }: FormProps) {
  const [purpose, setPurpose] = useState<DatasetPurpose | typeof OTHER_PURPOSE>(setup.purpose ?? (setup.setAside ? OTHER_PURPOSE : 'performance'));
  const [roles, setRoles] = useState<DatasetRoles>(setup.purpose ? setup.roles : startFor('performance'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Koora's guess at the columns and choices for one kind of dataset. */
  function startFor(kind: DatasetPurpose): DatasetRoles {
    const columns = guessRoles(kind, setup.columns);
    return { columns, ...usualChoices(kind, columns, setup) };
  }

  function setColumn(role: RoleKey, column: string) {
    if (!isDatasetPurpose(purpose)) return;
    const columns = { ...roles.columns, [role]: column || undefined };
    // A choice belongs to the values of its column, so it starts again with a new one.
    setRoles({ ...roles, currency: undefined, frequency: undefined, taken: undefined, low: undefined, ...usualChoices(purpose, columns, setup), columns });
  }

  async function save(dashboard: boolean) {
    setSaving(true);
    setError(null);
    const body = purpose === OTHER_PURPOSE ? { datasetId: setup.id, purpose } : { datasetId: setup.id, purpose, roles, dashboard };
    const answer = await call<CardSetResult & { ok?: true }>('/api/card-sets', body);
    setSaving(false);
    if ('error' in answer) setError(answer.error);
    else onSaved(answer.data.ok ? null : answer.data);
  }

  const valuesOf = (role: RoleKey) => setup.values[roles.columns[role] ?? '']?.map((v) => v.value) ?? [];
  const missing = isDatasetPurpose(purpose) ? PURPOSE_ROLES[purpose].filter((r) => r.required && !roles.columns[r.key]).map((r) => r.label.toLowerCase()) : [];
  // With no status ticked, leave that was refused would count too.
  if (purpose === 'leave' && valuesOf('status').length > 0 && !roles.taken?.length) missing.push('a status to count');

  return (
    <form
      className="mt-4 space-y-5 border-t border-neutral-800 pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
    >
      <Labelled label="What this dataset holds">
        {(id) => (
          <select
            id={id}
            value={purpose}
            disabled={saving}
            onChange={(e) => {
              const next = e.target.value as typeof purpose;
              setPurpose(next);
              if (next !== OTHER_PURPOSE) setRoles(next === setup.purpose ? setup.roles : startFor(next));
            }}
            className={`${FIELD} sm:max-w-xs`}
          >
            {DATASET_PURPOSES.map((p) => (
              <option key={p} value={p}>
                {PURPOSE_NAMES[p]}
              </option>
            ))}
            <option value={OTHER_PURPOSE}>None of these</option>
          </select>
        )}
      </Labelled>

      {isDatasetPurpose(purpose) && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            {PURPOSE_ROLES[purpose].map((role) => (
              <Labelled key={role.key} label={role.required ? role.label : `${role.label} (optional)`}>
                {(id) => (
                  <select id={id} value={roles.columns[role.key] ?? ''} disabled={saving} onChange={(e) => setColumn(role.key, e.target.value)} className={FIELD}>
                    <option value="" disabled={role.required}>
                      {role.required ? 'Choose a column' : 'Not in this dataset'}
                    </option>
                    {setup.columns
                      .filter((c) => role.types.includes(c.type))
                      .map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                  </select>
                )}
              </Labelled>
            ))}
          </div>

          {purpose === 'performance' && (
            <Labelled label="Count a rating as low when it is this or below">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={roles.low ?? ''}
                  disabled={saving}
                  onChange={(e) => setRoles({ ...roles, low: e.target.value === '' ? undefined : Number(e.target.value) })}
                  className={`${FIELD} max-w-28`}
                />
              )}
            </Labelled>
          )}

          {purpose === 'pay' && (valuesOf('currency').length > 0 || valuesOf('frequency').length > 0) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {(['currency', 'frequency'] as const).map(
                (role) =>
                  valuesOf(role).length > 0 && (
                    <Labelled key={role} label={role === 'currency' ? 'Currency to show' : 'Pay frequency to show'}>
                      {(id) => (
                        <select id={id} value={roles[role] ?? ''} disabled={saving} onChange={(e) => setRoles({ ...roles, [role]: e.target.value })} className={FIELD}>
                          {valuesOf(role).map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      )}
                    </Labelled>
                  ),
              )}
            </div>
          )}

          {purpose === 'leave' && valuesOf('status').length > 0 && (
            <fieldset>
              <legend className="text-xs font-medium text-neutral-300">Count leave when its status is</legend>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {valuesOf('status').map((v) => (
                  <label key={v} className="flex items-center gap-2 text-sm text-neutral-200">
                    <input
                      type="checkbox"
                      checked={roles.taken?.includes(v) ?? false}
                      disabled={saving}
                      onChange={(e) => setRoles({ ...roles, taken: e.target.checked ? [...(roles.taken ?? []), v] : roles.taken?.filter((t) => t !== v) })}
                      className="h-4 w-4 accent-teal-500"
                    />
                    {v}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          <ul className="space-y-1 text-xs text-neutral-400">
            {purpose === 'pay' && <li>Only Owners and Admins will see these amounts.</li>}
            {purpose === 'pay' && valuesOf('currency').length > 1 && <li>Currencies are never added together. Make this dashboard again for another one.</li>}
            {purpose !== 'leave' && <li>Averages are hidden for groups of fewer than {MIN_GROUP_SIZE} people.</li>}
          </ul>
        </>
      )}
      {purpose === OTHER_PURPOSE && <p className="text-xs text-neutral-400">Koora will stop offering cards for this dataset. Its rows and your other cards stay as they are.</p>}

      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {purpose === OTHER_PURPOSE ? (
          <button type="button" disabled={saving} onClick={() => void save(false)} className="rounded-full bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        ) : (
          <>
            <button type="submit" disabled={saving || missing.length > 0} className="rounded-full bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50">
              {saving ? 'Making it…' : 'Make the dashboard'}
            </button>
            <button type="button" disabled={saving || missing.length > 0} onClick={() => void save(false)} className="rounded-full border border-neutral-700 px-5 py-2 text-sm text-neutral-200 hover:border-neutral-500 disabled:opacity-50">
              Only save the columns
            </button>
          </>
        )}
        <button type="button" disabled={saving} onClick={onClose} className="text-sm text-neutral-400 hover:text-neutral-200">
          Cancel
        </button>
        {missing.length > 0 && <p className="text-xs text-amber-300">Still to choose: {missing.join(', ')}.</p>}
      </div>
    </form>
  );
}
