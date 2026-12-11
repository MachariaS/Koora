'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const CANONICAL_FIELDS = [
  'fullName',
  'email',
  'department',
  'jobTitle',
  'level',
  'employmentType',
  'status',
  'startDate',
  'endDate',
  'location',
  'externalId',
  'managerId',
] as const;

type CanonicalField = (typeof CANONICAL_FIELDS)[number];

export interface FieldMappingRow {
  id: string;
  sourceField: string;
  canonicalField: string;
  confidence: number;
  confirmedByUser: boolean;
  sampleValues: string[];
}

interface Props {
  importRunId: string;
  fieldMappings: FieldMappingRow[];
}

function confidenceBadge(score: number) {
  if (score >= 0.8)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
        <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
        High
      </span>
    );
  if (score >= 0.5)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Medium
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
      <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
      Low
    </span>
  );
}

export function MappingForm({ importRunId, fieldMappings }: Props) {
  const router = useRouter();

  // Local state: fieldMappingId → chosen canonicalField ('' = skip)
  const [selections, setSelections] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fieldMappings.map((fm) => [
        fm.id,
        fm.confidence >= 0.7 && fm.canonicalField ? fm.canonicalField : '',
      ]),
    ),
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    const mappings = Object.entries(selections).map(([fieldMappingId, canonicalField]) => ({
      fieldMappingId,
      canonicalField: canonicalField || null,
    }));

    try {
      const res = await fetch(`/api/imports/${importRunId}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mappings }),
      });

      if (!res.ok) {
        const body = (await res.json()) as { error?: string };
        throw new Error(body.error ?? 'Failed to confirm mappings.');
      }

      router.push(`/imports/${importRunId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3 text-left font-semibold">Source column</th>
              <th className="px-5 py-3 text-left font-semibold">Sample values</th>
              <th className="px-5 py-3 text-left font-semibold">Confidence</th>
              <th className="px-5 py-3 text-left font-semibold">Map to canonical field</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {fieldMappings.map((fm) => (
              <tr key={fm.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 font-mono text-slate-800">{fm.sourceField}</td>
                <td className="px-5 py-3 text-slate-500">
                  {fm.sampleValues.length > 0 ? (
                    <span className="space-x-1">
                      {fm.sampleValues.map((v, i) => (
                        <span
                          key={i}
                          className="inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs"
                        >
                          {v.length > 20 ? v.slice(0, 20) + '…' : v}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="italic text-slate-300">—</span>
                  )}
                </td>
                <td className="px-5 py-3">{confidenceBadge(fm.confidence)}</td>
                <td className="px-5 py-3">
                  <select
                    value={selections[fm.id] ?? ''}
                    onChange={(e) =>
                      setSelections((prev) => ({ ...prev, [fm.id]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500"
                  >
                    <option value="">— Skip this column —</option>
                    {CANONICAL_FIELDS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-full bg-teal-600 px-8 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
        >
          {isSubmitting ? 'Starting import…' : 'Run import →'}
        </button>
        <p className="text-xs text-slate-400">
          Columns set to &ldquo;Skip&rdquo; will not be imported.
        </p>
      </div>
    </form>
  );
}
