'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MAIN_BUTTON, SECOND_BUTTON } from './buttons';
import type { ColumnCleanup, ColumnCleanupFindings, DatasetChoice, DatasetDraftLink, RowCleanup, RowCleanupFindings } from '@koora/db';
import { CleanupCard, LinksCard } from './DatasetCleanup';

export interface DraftColumn {
  sourceField: string;
  label: string;
  type: 'string' | 'number' | 'date' | 'enum';
  sensitiveCategory: string | null;
  /** The shared dimension suggested for this column (F3.3). */
  dimension: string | null;
  sampleValues: string[];
  /** Clean-up rules worth offering (D3.4). */
  cleanup?: ColumnCleanupFindings;
}

export interface ExistingDataset {
  id: string;
  name: string;
}

interface Props {
  importRunId: string;
  /** The workbook this tab belongs to (F4): its setup can be saved and imported with the others. */
  workbookId?: string;
  draft: {
    name: string;
    description: string | null;
    timeColumn: string | null;
    grain: string;
    aiSuggested: boolean;
    rowCleanup?: RowCleanupFindings;
    links?: DatasetDraftLink[];
  };
  columns: DraftColumn[];
  datasets: ExistingDataset[];
  /** The dataset an earlier, failed try made: chosen to begin with, so there is no second copy. */
  retryDatasetId?: string;
  /** The setup saved earlier for this tab of a workbook (F4). */
  saved?: DatasetChoice;
}

const TYPES = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date / period' },
  { value: 'enum', label: 'Category' },
] as const;

const GRAINS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'year', label: 'Year' },
];

// Shared dimensions (F3.3): link a column to what other datasets share, so
// they can be broken down and divided together.
const DIMENSIONS = [
  { value: 'department', label: 'Department' },
  { value: 'location', label: 'Location' },
  { value: 'month', label: 'Month' },
  { value: 'employee', label: 'Employee ID' },
  { value: 'manager', label: 'Manager' },
] as const;

function dimensionFits(dimension: string, type: DraftColumn['type']): boolean {
  return dimension === 'month' ? type === 'date' : type === 'string' || type === 'enum';
}

interface ColumnState {
  label: string;
  type: DraftColumn['type'];
  include: boolean;
  dimension: string;
  cleanup: ColumnCleanup;
}

/**
 * Imports a file as a custom dataset (F3.2): rows that are not people, such
 * as visits by clinic by month. Columns become fields for cards and metrics.
 */
export function DatasetForm({ importRunId, workbookId, draft, columns, datasets, retryDatasetId, saved }: Props) {
  const router = useRouter();
  const [datasetId, setDatasetId] = useState(saved?.datasetId ?? retryDatasetId ?? '');
  const [name, setName] = useState(saved?.name ?? draft.name);
  const [description, setDescription] = useState((saved ? saved.description : draft.description) ?? '');
  const [timeColumn, setTimeColumn] = useState((saved ? saved.timeColumn : draft.timeColumn) ?? '');
  const [grain, setGrain] = useState<string>(saved?.grain ?? draft.grain);
  const [state, setState] = useState<Record<string, ColumnState>>(() =>
    Object.fromEntries(
      columns.map((c) => {
        const before = c.sensitiveCategory ? undefined : saved?.columns.find((s) => s.sourceField === c.sourceField);
        return [
          c.sourceField,
          before
            ? { label: before.label, type: before.type, include: before.include, dimension: before.dimension ?? '', cleanup: before.cleanup ?? {} }
            : {
                label: c.label,
                type: c.type,
                include: !c.sensitiveCategory,
                dimension: c.sensitiveCategory ? '' : (c.dimension ?? ''),
                cleanup: { blanks: !!c.cleanup?.blanks, numbers: !!c.cleanup?.numbers, merge: !!c.cleanup?.merge },
              },
        ];
      }),
    ),
  );
  // Repeated rows may be real, so leaving them out is the person's choice to make.
  const [rowRules, setRowRules] = useState<RowCleanup>(saved?.rowCleanup ?? { totals: !!draft.rowCleanup?.totals, duplicates: false });
  const linkKey = (l: DatasetDraftLink) => `${l.sourceField}|${l.fieldKey}`;
  const [linksOff, setLinksOff] = useState<ReadonlySet<string>>(
    () => new Set(saved ? (draft.links ?? []).filter((l) => !saved.links?.some((s) => s.sourceField === l.sourceField && s.fieldKey === l.fieldKey)).map(linkKey) : []),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dateColumns = useMemo(
    () => columns.filter((c) => state[c.sourceField]?.include && state[c.sourceField]?.type === 'date'),
    [columns, state],
  );
  const existing = datasets.find((d) => d.id === datasetId);
  // Links belong to the dataset, so they are offered only when one is being made.
  const links = existing
    ? []
    : (draft.links ?? []).filter((l) => state[l.sourceField]?.include && state[l.sourceField]?.type !== 'date');

  function update(sourceField: string, patch: Partial<ColumnState>) {
    setState((prev) => {
      const next = { ...prev, [sourceField]: { ...prev[sourceField]!, ...patch } };
      const col = next[sourceField]!;
      // A type the dimension does not fit clears it.
      if (col.dimension && !dimensionFits(col.dimension, col.type)) next[sourceField] = { ...col, dimension: '' };
      // One column per dimension: choosing it here takes it from another column.
      if (patch.dimension) {
        for (const [k, v] of Object.entries(next)) {
          if (k !== sourceField && v.dimension === patch.dimension) next[k] = { ...v, dimension: '' };
        }
      }
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const later = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'later';
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/imports/${importRunId}/dataset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(datasetId ? { datasetId } : {}),
          name: existing?.name ?? name,
          description: description || null,
          timeColumn: dateColumns.some((c) => c.sourceField === timeColumn) ? timeColumn : null,
          grain,
          columns: columns
            .filter((c) => !c.sensitiveCategory)
            .map((c) => {
              const { dimension, ...s } = state[c.sourceField]!;
              return { sourceField: c.sourceField, ...s, dimension: s.include && dimension ? dimension : null };
            }),
          ...(later ? { later } : {}),
          rowCleanup: rowRules,
          links: links.filter((l) => !linksOff.has(linkKey(l))).map(({ sourceField, fieldKey }) => ({ sourceField, fieldKey })),
        }),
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
      <div className="grid gap-4 rounded-2xl border border-neutral-700 bg-neutral-900 p-5 shadow-sm sm:grid-cols-2">
        {datasets.length > 0 && (
          <label className="space-y-1 text-sm sm:col-span-2">
            <span className="font-medium text-neutral-200">Add to</span>
            <select className={input} value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
              <option value="">A new dataset</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} (add rows)
                </option>
              ))}
            </select>
          </label>
        )}
        {!existing && (
          <>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-neutral-200">Dataset name</span>
              <input className={input} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-neutral-200">Description (optional)</span>
              <input className={input} value={description} maxLength={160} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-neutral-200">Time column</span>
              <select className={input} value={timeColumn} onChange={(e) => setTimeColumn(e.target.value)}>
                <option value="">None</option>
                {dateColumns.map((c) => (
                  <option key={c.sourceField} value={c.sourceField}>
                    {state[c.sourceField]?.label ?? c.sourceField}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium text-neutral-200">Chart by</span>
              <select className={input} value={grain} onChange={(e) => setGrain(e.target.value)}>
                {GRAINS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {draft.aiSuggested && !existing && (
          <p className="text-xs text-neutral-500 sm:col-span-2">
            Name and labels suggested by AI from the column names and a few redacted sample values. Check them before you import.
          </p>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-neutral-700 bg-neutral-900 shadow-sm">
        <table className="min-w-full divide-y divide-neutral-800 text-sm">
          <thead className="bg-neutral-800/50 text-xs uppercase tracking-wide text-neutral-400">
            <tr>
              <th className="px-5 py-3 text-left font-semibold">Import</th>
              <th className="px-5 py-3 text-left font-semibold">Source column</th>
              <th className="px-5 py-3 text-left font-semibold">Sample values</th>
              <th className="px-5 py-3 text-left font-semibold">Label</th>
              <th className="px-5 py-3 text-left font-semibold">Type</th>
              <th className="px-5 py-3 text-left font-semibold">
                <span title="Link a column to what your other data shares, such as location, to compare datasets side by side">
                  Shared as
                </span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {columns.map((c) => {
              const s = state[c.sourceField]!;
              return (
                <tr key={c.sourceField} className={s.include ? '' : 'bg-neutral-800/50 text-neutral-500'}>
                  <td className="px-5 py-3">
                    <input
                      type="checkbox"
                      aria-label={`Import ${c.sourceField}`}
                      checked={s.include}
                      disabled={!!c.sensitiveCategory}
                      onChange={(e) => update(c.sourceField, { include: e.target.checked })}
                    />
                  </td>
                  <td className="px-5 py-3 font-mono text-white">
                    {c.sourceField}
                    {c.sensitiveCategory && (
                      <span className="ml-2 rounded-full bg-red-950/40 px-2 py-0.5 font-sans text-xs text-red-300">
                        {c.sensitiveCategory} data, not imported
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-neutral-400">
                    {c.sampleValues.length > 0 && !c.sensitiveCategory ? (
                      <span className="space-x-1">
                        {c.sampleValues.map((v, i) => (
                          <span key={i} className="inline-block rounded bg-neutral-800 px-1.5 py-0.5 font-mono text-xs">
                            {v.length > 20 ? v.slice(0, 20) + '…' : v}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="italic text-neutral-600">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    <input
                      className={input}
                      value={s.label}
                      maxLength={80}
                      disabled={!s.include}
                      aria-label={`Label for ${c.sourceField}`}
                      onChange={(e) => update(c.sourceField, { label: e.target.value })}
                    />
                  </td>
                  <td className="px-5 py-3">
                    <select
                      className={input}
                      value={s.type}
                      disabled={!s.include}
                      aria-label={`Type of ${c.sourceField}`}
                      onChange={(e) => update(c.sourceField, { type: e.target.value as DraftColumn['type'] })}
                    >
                      {TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-5 py-3">
                    <select
                      className={input}
                      value={s.dimension}
                      disabled={!s.include}
                      aria-label={`Shared dimension of ${c.sourceField}`}
                      onChange={(e) => update(c.sourceField, { dimension: e.target.value })}
                    >
                      <option value="">—</option>
                      {DIMENSIONS.filter((d) => dimensionFits(d.value, s.type)).map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <CleanupCard
        columns={columns.filter((c) => state[c.sourceField]!.include).map((c) => ({ ...state[c.sourceField]!, sourceField: c.sourceField, found: c.cleanup ?? {} }))}
        rows={draft.rowCleanup ?? {}}
        rowRules={rowRules}
        onColumn={update}
        onRows={(patch) => setRowRules((prev) => ({ ...prev, ...patch }))}
      />

      <LinksCard
        links={links.map((l) => ({ ...l, id: linkKey(l), label: state[l.sourceField]!.label, on: !linksOff.has(linkKey(l)) }))}
        onToggle={(id, on) =>
          setLinksOff((prev) => {
            const next = new Set(prev);
            if (on) next.delete(id);
            else next.add(id);
            return next;
          })
        }
      />

      {error && (
        <p className="rounded-xl border border-red-900 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}</p>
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
          {isSubmitting ? 'Starting import…' : workbookId ? 'Import only this tab' : 'Import dataset →'}
        </button>
        <p className="text-xs text-neutral-500">Each row becomes one dataset row. Use it in custom cards and metrics.</p>
      </div>
    </form>
  );
}
