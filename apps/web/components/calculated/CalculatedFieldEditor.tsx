'use client';

import { useEffect, useRef, useState } from 'react';
import { send, type CalculatedFieldView, type CalculatedFieldsData, type FormulaPreview } from './api';

const INPUT = 'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white placeholder:text-neutral-500 focus:border-teal-500 focus:outline-none';
const BUTTON = 'shrink-0 rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs text-neutral-200 hover:border-neutral-500 disabled:opacity-50';
const RESULT_NAMES: Record<FormulaPreview['type'], string> = { number: 'a number', date: 'a date', string: 'text', enum: 'text' };

interface Props {
  /** The field to change; a new one otherwise. */
  existing?: CalculatedFieldView;
  /** The dataset a new field starts on. */
  entity?: string;
  onClose: () => void;
  onSaved: (label: string) => void;
}

/**
 * Writes a calculated field (D1.5): describe it or type the formula, try it on
 * a few records, then save. Saving waits for a test of the formula as it stands.
 */
export function CalculatedFieldEditor({ existing, entity: startEntity, onClose, onSaved }: Props) {
  const [data, setData] = useState<CalculatedFieldsData | null>(null);
  const [entity, setEntity] = useState(existing?.entity ?? startEntity ?? 'employee');
  const [prompt, setPrompt] = useState('');
  const [label, setLabel] = useState(existing?.label ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [formula, setFormula] = useState(existing?.formula ?? '');
  const [tested, setTested] = useState<{ formula: string; entity: string; preview: FormulaPreview } | null>(null);
  const [busy, setBusy] = useState<'suggest' | 'test' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.focus();
    send<CalculatedFieldsData>('/api/calculated-fields', 'GET')
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, []);

  const dataset = data?.datasets.find((d) => d.entity === entity);
  const current = tested && tested.formula === formula && tested.entity === entity ? tested.preview : null;

  async function run(kind: 'suggest' | 'test' | 'save', work: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  async function test(text: string) {
    const { preview } = await send<{ preview: FormulaPreview }>('/api/calculated-fields/preview', 'POST', { entity, formula: text });
    setTested({ formula: text, entity, preview });
  }

  const suggest = () =>
    run('suggest', async () => {
      const s = await send<{ formula: string; label?: string }>('/api/calculated-fields/suggest', 'POST', { entity, prompt });
      setFormula(s.formula);
      if (!label.trim() && s.label) setLabel(s.label);
      await test(s.formula);
    });

  const save = () =>
    run('save', async () => {
      const body = { label, description: description.trim() || null, formula };
      if (existing) await send(`/api/calculated-fields/${existing.id}`, 'PATCH', body);
      else await send('/api/calculated-fields', 'POST', { entity, ...body });
      onSaved(label.trim());
    });

  function insert(text: string) {
    const el = box.current;
    const at = el?.selectionStart ?? formula.length;
    setFormula(formula.slice(0, at) + text + formula.slice(el?.selectionEnd ?? at));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  }

  // A label two fields share only works as a key.
  const nameOf = (f: { key: string; label: string }) =>
    f.label.includes(']') || dataset!.fields.filter((x) => x.label.toLowerCase() === f.label.toLowerCase()).length > 1 ? f.key : f.label;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={(e) => e.stopPropagation()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={existing ? 'Edit calculated field' : 'New calculated field'}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
        className="max-h-[85vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl bg-neutral-900 p-6 shadow-2xl ring-1 ring-neutral-800 focus:outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">{existing ? 'Edit calculated field' : 'New calculated field'}</h2>
            <p className="text-sm text-neutral-400">A value worked out for each record from its other fields.</p>
          </div>
          <button type="button" onClick={onClose} className={BUTTON}>Close</button>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Dataset</span>
          <select value={entity} disabled={Boolean(existing) || !data} onChange={(e) => setEntity(e.target.value)} className={INPUT}>
            {(data?.datasets ?? [{ entity, label: 'Loading…' }]).map((d) => (
              <option key={d.entity} value={d.entity}>{d.label}</option>
            ))}
          </select>
        </label>

        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void suggest();
          }}
        >
          <label htmlFor="calc-prompt" className="text-xs font-medium text-neutral-400">Describe it, and Koora writes the formula</label>
          <div className="flex gap-2">
            <input
              id="calc-prompt"
              value={prompt}
              maxLength={500}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Tenure in months, from start date to end date or today"
              className={INPUT}
            />
            <button type="submit" disabled={!prompt.trim() || busy !== null} className={BUTTON}>{busy === 'suggest' ? 'Writing…' : 'Write formula'}</button>
          </div>
        </form>

        <div className="space-y-1.5">
          <label htmlFor="calc-formula" className="text-xs font-medium text-neutral-400">Formula</label>
          <textarea
            id="calc-formula"
            ref={box}
            value={formula}
            maxLength={1000}
            rows={3}
            spellCheck={false}
            onChange={(e) => setFormula(e.target.value)}
            placeholder="months_between([Start date], if_blank([End date], today()))"
            className={`${INPUT} font-mono`}
          />
          <div className="flex flex-wrap gap-2">
            <select aria-label="Insert a field" value="" disabled={!dataset} onChange={(e) => insert(`[${e.target.value}]`)} className={BUTTON}>
              <option value="">Insert a field…</option>
              {dataset?.fields.map((f) => (
                <option key={f.key} value={nameOf(f)}>{f.label}</option>
              ))}
            </select>
            <select aria-label="Insert a function" value="" disabled={!data} onChange={(e) => insert(e.target.value)} className={BUTTON}>
              <option value="">Insert a function…</option>
              {data?.functions.map((f) => (
                <option key={f.name} value={f.use}>{f.use}</option>
              ))}
            </select>
            <button type="button" disabled={!formula.trim() || busy !== null} onClick={() => void run('test', () => test(formula))} className={BUTTON}>
              {busy === 'test' ? 'Testing…' : 'Test on sample records'}
            </button>
          </div>
          <details className="text-xs text-neutral-400">
            <summary className="cursor-pointer">What each function does</summary>
            <dl className="mt-2 max-h-40 space-y-1 overflow-y-auto">
              {data?.functions.map((f) => (
                <div key={f.name}>
                  <dt className="inline font-mono text-neutral-200">{f.use}</dt> <dd className="inline">{f.does}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>

        {error && <p role="alert" className="rounded-lg border border-red-900 bg-red-950/40 px-3 py-2 text-sm text-red-300">{error}</p>}

        {current && (
          <div className="space-y-2">
            <p className="text-xs text-neutral-400">
              Works. The result is {RESULT_NAMES[current.type]}.
              {current.restricted && ' It reads a restricted field, so only Owners and Admins will see it.'}
            </p>
            {current.samples.length === 0 ? (
              <p className="text-xs text-neutral-500">This dataset has no records to test on yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-neutral-800">
                <table className="w-full text-left text-xs">
                  <thead className="text-neutral-500">
                    <tr>
                      {current.inputs.map((name, i) => <th key={i} className="px-3 py-2 font-medium">{name}</th>)}
                      <th className="px-3 py-2 font-medium text-teal-400">{label.trim() || 'Result'}</th>
                    </tr>
                  </thead>
                  <tbody className="text-neutral-300">
                    {current.samples.map((s, i) => (
                      <tr key={i} className="border-t border-neutral-800">
                        {s.inputs.map((v, j) => <td key={j} className="px-3 py-1.5">{v ?? '—'}</td>)}
                        <td className="px-3 py-1.5 font-medium text-white">{s.result ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Name</span>
            <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="Tenure in months" className={INPUT} />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-neutral-400">Note (optional)</span>
            <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className={INPUT} />
          </label>
        </div>

        <div className="flex items-center justify-end gap-3">
          {!current && formula.trim() && <span className="text-xs text-neutral-500">Test the formula before saving.</span>}
          <button
            type="button"
            disabled={!current || !label.trim() || busy !== null}
            onClick={() => void save()}
            className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
          >
            {busy === 'save' ? 'Saving…' : 'Save field'}
          </button>
        </div>
      </div>
    </div>
  );
}
