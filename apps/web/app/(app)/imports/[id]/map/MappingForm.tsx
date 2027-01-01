'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MAIN_BUTTON, SECOND_BUTTON } from './buttons';
import {
  MappingChoiceCell,
  choicesPayload,
  initialChoice,
  type MappingChoice,
} from '@/components/data-sources/MappingChoice';

export interface FieldMappingRow {
  id: string;
  sourceField: string;
  canonicalField: string;
  confidence: number;
  confirmedByUser: boolean;
  sampleValues: string[];
  customLabel: string | null;
  customType: string | null;
  sensitiveCategory: string | null;
}

interface Props {
  importRunId: string;
  /** The workbook this tab belongs to (F4): its setup can be saved and imported with the others. */
  workbookId?: string;
  fieldMappings: FieldMappingRow[];
}

function confidenceBadge(score: number) {
  if (score >= 0.8)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        High
      </span>
    );
  if (score >= 0.5)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-400">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Medium
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-neutral-800 px-2 py-0.5 text-xs font-medium text-neutral-400">
      <span className="h-1.5 w-1.5 rounded-full bg-neutral-500" />
      Low
    </span>
  );
}

export function MappingForm({ importRunId, workbookId, fieldMappings }: Props) {
  const router = useRouter();

  // Local state: fieldMappingId → chosen mapping
  const [selections, setSelections] = useState<Record<string, MappingChoice>>(() =>
    Object.fromEntries(fieldMappings.map((fm) => [fm.id, initialChoice(fm)])),
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const later = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'later';
    setIsSubmitting(true);
    setError(null);

    const mappings = choicesPayload(fieldMappings, selections);

    try {
      const res = await fetch(`/api/imports/${importRunId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mappings, ...(later ? { later } : {}) }),
      });

      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? 'Failed to confirm mappings.');
      }

      router.push(later ? `/imports/workbook/${workbookId}` : `/imports/${importRunId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-neutral-700 bg-neutral-900 shadow-sm">
        <table className="min-w-full divide-y divide-neutral-800 text-sm">
          <thead className="bg-neutral-800/50 text-xs uppercase tracking-wide text-neutral-400">
            <tr>
              <th className="px-5 py-3 text-left font-semibold">Source column</th>
              <th className="px-5 py-3 text-left font-semibold">Sample values</th>
              <th className="px-5 py-3 text-left font-semibold">Confidence</th>
              <th className="px-5 py-3 text-left font-semibold">Map to</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {fieldMappings.map((fm) => (
              <tr key={fm.id} className="hover:bg-neutral-800/50">
                <td className="px-5 py-3 font-mono text-white">{fm.sourceField}</td>
                <td className="px-5 py-3 text-neutral-400">
                  {fm.sampleValues.length > 0 ? (
                    <span className="space-x-1">
                      {fm.sampleValues.map((v, i) => (
                        <span
                          key={i}
                          className="inline-block rounded bg-neutral-800 px-1.5 py-0.5 font-mono text-xs"
                        >
                          {v.length > 20 ? v.slice(0, 20) + '…' : v}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="italic text-neutral-600">—</span>
                  )}
                </td>
                <td className="px-5 py-3">{confidenceBadge(fm.confidence)}</td>
                <td className="px-5 py-3">
                  <MappingChoiceCell
                    column={fm}
                    choice={selections[fm.id] ?? initialChoice(fm)}
                    onChange={(choice) => setSelections((prev) => ({ ...prev, [fm.id]: choice }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && (
        <p className="rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {workbookId && (
          <button
            type="submit"
            value="later"
            disabled={isSubmitting}
            className="rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60"
          >
            Save and go back
          </button>
        )}
        <button
          type="submit"
          disabled={isSubmitting}
          className={workbookId ? SECOND_BUTTON : MAIN_BUTTON}
        >
          {isSubmitting ? 'Starting import…' : workbookId ? 'Import only this tab' : 'Run import →'}
        </button>
        <p className="text-xs text-neutral-500">
          Columns set to &ldquo;Skip&rdquo; will not be imported. Custom fields can be used in metrics and cards.
        </p>
      </div>
    </form>
  );
}
