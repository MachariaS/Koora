'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalculatedFieldEditor } from '@/components/calculated/CalculatedFieldEditor';
import { send, type CalculatedFieldView, type CalculatedFieldsData } from '@/components/calculated/api';

const BUTTON = 'shrink-0 rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50';

/** Calculated fields (D1.5): values worked out from a record's other fields, for any card to use. */
export function CalculatedFieldsSection({ onError }: { onError: (message: string | null) => void }) {
  const [fields, setFields] = useState<CalculatedFieldView[] | null>(null);
  const [editing, setEditing] = useState<CalculatedFieldView | 'new' | null>(null);
  const [removed, setRemoved] = useState<CalculatedFieldView | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      send<CalculatedFieldsData>('/api/calculated-fields', 'GET')
        .then((d) => setFields(d.calculated))
        .catch((err: Error) => onError(err.message)),
    [onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function change(work: () => Promise<unknown>, undo: CalculatedFieldView | null) {
    setBusy(true);
    onError(null);
    try {
      await work();
      setRemoved(undo);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Calculated fields</h2>
          <p className="text-sm text-neutral-400">
            Values worked out from a record&apos;s other fields, such as tenure in months or a pay band. Use them in cards like any other field.
          </p>
        </div>
        <button className={BUTTON} onClick={() => setEditing('new')}>New field</button>
      </div>

      {removed && (
        <div className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-2 text-xs text-neutral-300">
          <span>Removed {removed.label}. Cards that use it show an error until it is back.</span>
          <button className={BUTTON} disabled={busy} onClick={() => void change(() => send(`/api/calculated-fields/${removed.id}`, 'PATCH', { restore: true }), null)}>
            Undo
          </button>
        </div>
      )}

      {fields === null ? (
        <div className="h-20 animate-pulse rounded-xl bg-neutral-900" />
      ) : fields.length === 0 ? (
        <p className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm text-neutral-500">None yet.</p>
      ) : (
        <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 bg-neutral-900/60">
          {fields.map((f) => (
            <li key={f.id} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0 space-y-1">
                <p className="text-sm text-neutral-100">{f.label} <span className="text-xs text-neutral-500">{f.dataset}</span></p>
                {f.description && <p className="text-xs text-neutral-400">{f.description}</p>}
                <p className="break-words font-mono text-xs text-neutral-400">{f.formula}</p>
                {f.problem && <p className="text-xs text-amber-400">Not working: {f.problem}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <button className={BUTTON} disabled={busy} aria-label={`Edit ${f.label}`} onClick={() => setEditing(f)}>Edit</button>
                <button className={BUTTON} disabled={busy} aria-label={`Remove ${f.label}`} onClick={() => void change(() => send(`/api/calculated-fields/${f.id}`, 'DELETE'), f)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <CalculatedFieldEditor
          existing={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </section>
  );
}
