'use client';

import { useCallback, useEffect, useState } from 'react';

interface FieldRef {
  fieldKey: string;
  label: string;
  dataset: string;
}

interface DimensionState {
  key: string;
  label: string;
  builtin: FieldRef[];
  links: Array<FieldRef & { id: string }>;
  eligible: FieldRef[];
  aliases: Array<{ id: string; alias: string; canonical: string }>;
}

type Undo = { message: string; body: Record<string, string> };

async function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Something went wrong.');
  return data as T;
}

const BUTTON = 'shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50';
const INPUT = 'rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-none';

/**
 * Shared dimensions (F3.3): which column of each dataset is the department,
 * location, month, employee or manager, and which spellings mean the same
 * value. Cards then break down and divide across datasets by them.
 */
export function DimensionsSection(props: { onError: (message: string | null) => void }) {
  const { onError } = props;
  const [dimensions, setDimensions] = useState<DimensionState[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);

  const load = useCallback(
    () =>
      send<{ dimensions: DimensionState[] }>('/api/dimensions', 'GET')
        .then((d) => setDimensions(d.dimensions))
        .catch((err) => onError(err instanceof Error ? err.message : 'Could not load shared dimensions.')),
    [onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => Promise<unknown>, nextUndo: Undo | null = null) {
    setBusy(true);
    onError(null);
    try {
      await fn();
      setUndo(nextUndo);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">Shared dimensions</h2>
        <p className="text-sm text-neutral-400">
          Say which column of each dataset is the department, location or month, so cards can compare datasets, for
          example visits per clinician by location. Values match ignoring case and punctuation; add an alias when two
          spellings mean the same place.
        </p>
      </div>

      {undo && (
        <div className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs text-neutral-300">
          <span>{undo.message}</span>
          <button className={BUTTON} disabled={busy} onClick={() => void run(() => send('/api/dimensions', 'POST', undo.body))}>
            Undo
          </button>
        </div>
      )}

      {dimensions === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : (
        dimensions.map((d) => <DimensionCard key={d.key} dimension={d} busy={busy} run={run} />)
      )}
    </section>
  );
}

function DimensionCard(props: {
  dimension: DimensionState;
  busy: boolean;
  run: (fn: () => Promise<unknown>, undo?: Undo | null) => Promise<void>;
}) {
  const { dimension: d, busy, run } = props;
  const [fieldKey, setFieldKey] = useState('');
  const [alias, setAlias] = useState('');
  const [canonical, setCanonical] = useState('');
  const fields = [...d.builtin, ...d.links];
  // Month values are periods, so spellings never differ.
  const takesAliases = d.key !== 'month';

  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <p className="text-sm font-medium text-neutral-100">{d.label}</p>

      <div className="space-y-1.5">
        {fields.length === 0 ? (
          <p className="text-xs text-neutral-500">No dataset has a {d.label.toLowerCase()} field yet.</p>
        ) : (
          d.builtin.map((f) => (
            <p key={f.fieldKey} className="text-xs text-neutral-400">
              {f.dataset}: {f.label} <span className="text-neutral-600">(built in)</span>
            </p>
          ))
        )}
        {d.links.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-3">
            <p className="text-xs text-neutral-300">
              {l.dataset}: {l.label}
            </p>
            <button
              className={BUTTON}
              disabled={busy}
              onClick={() =>
                void run(() => send(`/api/dimensions/links/${l.id}`, 'DELETE'), {
                  message: `Unlinked ${l.dataset}: ${l.label} from ${d.label.toLowerCase()}.`,
                  body: { kind: 'link', dimension: d.key, fieldKey: l.fieldKey },
                })
              }
            >
              Unlink
            </button>
          </div>
        ))}
      </div>

      {d.eligible.length > 0 && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!fieldKey) return;
            void run(() => send('/api/dimensions', 'POST', { kind: 'link', dimension: d.key, fieldKey })).then(() => setFieldKey(''));
          }}
        >
          <select
            className={INPUT}
            value={fieldKey}
            aria-label={`Field to link as ${d.label}`}
            onChange={(e) => setFieldKey(e.target.value)}
          >
            <option value="">Link a field…</option>
            {d.eligible.map((f) => (
              <option key={f.fieldKey} value={f.fieldKey}>
                {f.dataset}: {f.label}
              </option>
            ))}
          </select>
          <button type="submit" className={BUTTON} disabled={busy || !fieldKey}>
            Link
          </button>
        </form>
      )}

      {takesAliases && (
        <div className="space-y-1.5 border-t border-neutral-800 pt-3">
          {d.aliases.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-3">
              <p className="text-xs text-neutral-300">
                “{a.alias}” means “{a.canonical}”
              </p>
              <button
                className={BUTTON}
                disabled={busy}
                onClick={() =>
                  void run(() => send(`/api/dimensions/aliases/${a.id}`, 'DELETE'), {
                    message: `Removed “${a.alias}” → “${a.canonical}”.`,
                    body: { kind: 'alias', dimension: d.key, alias: a.alias, canonical: a.canonical },
                  })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => send('/api/dimensions', 'POST', { kind: 'alias', dimension: d.key, alias, canonical })).then(() => {
                setAlias('');
                setCanonical('');
              });
            }}
          >
            <input
              className={INPUT}
              value={alias}
              maxLength={120}
              placeholder="Kiambu Rd"
              aria-label={`${d.label} spelling to match`}
              onChange={(e) => setAlias(e.target.value)}
            />
            <span className="text-xs text-neutral-500">means</span>
            <input
              className={INPUT}
              value={canonical}
              maxLength={120}
              placeholder="Kiambu Road"
              aria-label={`${d.label} value it means`}
              onChange={(e) => setCanonical(e.target.value)}
            />
            <button type="submit" className={BUTTON} disabled={busy || !alias.trim() || !canonical.trim()}>
              Add alias
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
