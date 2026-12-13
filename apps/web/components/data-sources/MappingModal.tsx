'use client';

import { useEffect, useState } from 'react';
import {
  MappingChoiceCell,
  choicesPayload,
  initialChoice,
  type MappableColumn,
  type MappingChoice,
} from './MappingChoice';

interface FieldMappingRow extends MappableColumn {
  confirmedByUser: boolean;
}

interface FieldMappingsResponse {
  ready: boolean;
  fieldMappings: FieldMappingRow[];
  sampleRows: Record<string, string[]>;
}

/** What saving a mapping returns: the mapping it replaced, for undo (F3.5). */
export interface MappingSaved {
  previous: ReturnType<typeof choicesPayload>;
  importRunId?: string;
}

interface Props {
  dataSourceId: string;
  /** `edit` changes the mapping of a source that already holds data. */
  mode?: 'setup' | 'edit';
  onClose: () => void;
  onConfirmed: (saved: MappingSaved) => void;
}

function ConfidenceBadge({ score }: { score: number }) {
  if (score >= 0.8) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400 ring-1 ring-emerald-500/30">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        High
      </span>
    );
  }
  if (score >= 0.5) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-400 ring-1 ring-amber-500/30">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        Medium
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-neutral-700/50 px-2 py-0.5 text-xs font-medium text-neutral-400 ring-1 ring-neutral-600">
      <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" />
      Low
    </span>
  );
}

export function MappingModal({ dataSourceId, mode = 'setup', onClose, onConfirmed }: Props) {
  const editing = mode === 'edit';
  const [ready, setReady] = useState(false);
  const [fieldMappings, setFieldMappings] = useState<FieldMappingRow[]>([]);
  const [sampleRows, setSampleRows] = useState<Record<string, string[]>>({});
  const [selections, setSelections] = useState<Record<string, MappingChoice>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const res = await fetch(`/api/data-sources/${dataSourceId}/field-mappings`);
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as FieldMappingsResponse;
        if (cancelled) return;

        if (data.ready) {
          setReady(true);
          setFieldMappings(data.fieldMappings);
          setSampleRows(data.sampleRows);
          setSelections((prev) => {
            if (Object.keys(prev).length > 0) return prev;
            return Object.fromEntries(data.fieldMappings.map((fm) => [fm.id, initialChoice(fm)]));
          });
        }
      } catch {
        // network blip — keep polling
      }
    }

    void poll();
    const interval = setInterval(poll, 3000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [dataSourceId]);

  async function handleConfirm() {
    setSubmitting(true);
    setError(null);

    const mappings = choicesPayload(fieldMappings, selections);

    try {
      const res = await fetch(`/api/data-sources/${dataSourceId}/field-mappings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mappings }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string } & Partial<MappingSaved>;
      if (!res.ok) throw new Error(body.error ?? 'Failed to confirm mappings.');
      onConfirmed({ previous: body.previous ?? [], importRunId: body.importRunId });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        className="w-full max-w-3xl rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              {editing ? 'Edit column mapping' : 'Map your spreadsheet columns'}
            </h2>
            {editing ? (
              <p className="mt-1 text-sm text-neutral-400">
                Saving reads this source again with the new mapping. People already imported are
                updated in place, matched by ID, email or name, so nobody is added twice. Values
                in mapped columns replace edits made in Koora since the last import.
              </p>
            ) : (
              <p className="mt-1 text-sm text-neutral-400">
                Tell us which column holds each piece of information — this is what powers
                headcount, department, and other dashboard metrics.
              </p>
            )}
          </div>
          <button onClick={onClose} className="text-neutral-400 hover:text-neutral-200">
            <svg className="h-4 w-4" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        {!ready ? (
          <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-950 px-4 py-6 text-sm text-neutral-400">
            <svg className="h-5 w-5 animate-spin text-teal-500" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
            </svg>
            Detecting columns from your sheet…
          </div>
        ) : (
          <>
            <div className="max-h-[50vh] overflow-auto rounded-xl border border-neutral-800">
              <table className="min-w-full divide-y divide-neutral-800 text-sm">
                <thead className="bg-neutral-950 text-xs uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold">Column</th>
                    <th className="px-4 py-3 text-left font-semibold">Sample values</th>
                    <th className="px-4 py-3 text-left font-semibold">Confidence</th>
                    <th className="px-4 py-3 text-left font-semibold">Maps to</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800">
                  {fieldMappings.map((fm) => (
                    <tr key={fm.id} className="hover:bg-neutral-800/40">
                      <td className="px-4 py-3 font-mono text-neutral-200">{fm.sourceField}</td>
                      <td className="px-4 py-3 text-neutral-500">
                        {(sampleRows[fm.sourceField] ?? []).length > 0 ? (
                          <span className="space-x-1">
                            {(sampleRows[fm.sourceField] ?? []).map((v, i) => (
                              <span key={i} className="inline-block rounded bg-neutral-800 px-1.5 py-0.5 font-mono text-xs">
                                {v.length > 18 ? v.slice(0, 18) + '…' : v}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="italic text-neutral-600">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <ConfidenceBadge score={fm.confidence} />
                      </td>
                      <td className="px-4 py-3">
                        <MappingChoiceCell
                          dark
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

            {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

            <div className="mt-5 flex items-center gap-4">
              <button
                onClick={onClose}
                className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-400 hover:text-neutral-200"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                disabled={submitting}
                className="rounded-full bg-teal-600 px-6 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
              >
                {submitting
                  ? editing ? 'Saving…' : 'Starting sync…'
                  : editing ? 'Save & re-import →' : 'Confirm & sync →'}
              </button>
              <p className="text-xs text-neutral-500">Columns set to &ldquo;Skip&rdquo; won&rsquo;t be imported.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
