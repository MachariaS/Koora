'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MAIN_BUTTON, SECOND_BUTTON } from './buttons';

export interface HiringFieldOption {
  key: string;
  label: string;
  hint?: string;
  required?: boolean;
}

interface Props {
  importRunId: string;
  /** The workbook this tab belongs to (F4): its setup can be saved and imported with the others. */
  workbookId?: string;
  kind: 'jobs' | 'applications' | 'offers';
  fields: HiringFieldOption[];
  /** The file's columns, with a few values each. */
  columns: { name: string; sampleValues: string[] }[];
  /** Field key → the column suggested from the headers. */
  suggested: Record<string, string>;
}

const NOUNS = { jobs: 'job', applications: 'application', offers: 'offer' } as const;

/**
 * Imports a file as jobs, applications or offers (K3). Each field takes a
 * column of the file; columns left unchosen are kept as custom fields.
 */
export function HiringForm({ importRunId, workbookId, kind, fields, columns, suggested }: Props) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Record<string, string>>(suggested);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const samples = new Map(columns.map((c) => [c.name, c.sampleValues]));
  const missing = fields.filter((f) => f.required && !chosen[f.key]);

  function choose(key: string, column: string) {
    setChosen((prev) => {
      const next: Record<string, string> = {};
      // A column holds one field: choosing it here takes it from another.
      for (const [k, v] of Object.entries(prev)) if (k !== key && v !== column) next[k] = v;
      if (column) next[key] = column;
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const later = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'later';
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/imports/${importRunId}/hiring`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, columns: chosen, ...(later ? { later } : {}) }),
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? 'Could not start the import.');
      }
      router.push(later ? `/imports/workbook/${workbookId}` : `/imports/${importRunId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setIsSubmitting(false);
    }
  }

  const input =
    'w-full rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500';

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="overflow-x-auto rounded-2xl border border-neutral-700 bg-neutral-900 shadow-sm">
        <table className="min-w-full divide-y divide-neutral-800 text-sm">
          <thead className="bg-neutral-800/50 text-xs uppercase tracking-wide text-neutral-400">
            <tr>
              <th className="px-5 py-3 text-left font-semibold">Field</th>
              <th className="px-5 py-3 text-left font-semibold">Column</th>
              <th className="px-5 py-3 text-left font-semibold">Sample values</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {fields.map((f) => {
              const column = chosen[f.key] ?? '';
              return (
                <tr key={f.key}>
                  <td className="px-5 py-3 align-top">
                    <span className="font-medium text-white">{f.label}</span>
                    {f.required && <span className="ml-1 text-teal-400" aria-label="required">*</span>}
                    {f.hint && <span className="mt-0.5 block max-w-xs text-xs text-neutral-500">{f.hint}</span>}
                  </td>
                  <td className="px-5 py-3 align-top">
                    <select
                      className={input}
                      aria-label={`Column for ${f.label}`}
                      value={column}
                      onChange={(e) => choose(f.key, e.target.value)}
                    >
                      <option value="">{f.required ? 'Choose a column' : 'Not in this file'}</option>
                      {columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-5 py-3 align-top text-xs text-neutral-400">
                    {(samples.get(column) ?? []).join(', ') || '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {error && <p className="rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}</p>}

      <div className="flex flex-wrap items-center gap-4">
        {workbookId && (
          <button
            type="submit"
            value="later"
            disabled={isSubmitting || missing.length > 0}
            className="rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60"
          >
            Save and go back
          </button>
        )}
        <button
          type="submit"
          disabled={isSubmitting || missing.length > 0}
          className={workbookId ? SECOND_BUTTON : MAIN_BUTTON}
        >
          {isSubmitting ? 'Starting import…' : workbookId ? 'Import only this tab' : `Import ${kind} →`}
        </button>
        <p className="text-xs text-neutral-500">
          {missing.length > 0
            ? `Choose a column for ${missing.map((f) => f.label).join(', ')}.`
            : `Each row is one ${NOUNS[kind]}, matched by its ID, so importing again updates it. Other columns are kept as custom fields.`}
        </p>
      </div>
    </form>
  );
}
