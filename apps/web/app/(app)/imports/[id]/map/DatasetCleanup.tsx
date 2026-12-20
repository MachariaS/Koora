'use client';

import type { CleanupFinding, ColumnCleanup, ColumnCleanupFindings, DatasetDraftLink, RowCleanup, RowCleanupFindings } from '@koora/db';

type ColumnType = 'string' | 'number' | 'date' | 'enum';

interface CleanupColumn {
  sourceField: string;
  label: string;
  type: ColumnType;
  cleanup: ColumnCleanup;
  found: ColumnCleanupFindings;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const examples = (f: CleanupFinding) => (f.examples.length ? ` (${f.examples.join(', ')})` : '');

function Option({ checked, onChange, title, detail }: { checked: boolean; onChange: (on: boolean) => void; title: string; detail: string }) {
  return (
    <label className="flex items-start gap-3 px-5 py-3 text-sm">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="text-neutral-200">{title}</span>
        <span className="block break-words text-xs text-neutral-500">{detail}</span>
      </span>
    </label>
  );
}

function Card({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-neutral-700 bg-neutral-900 shadow-sm">
      <header className="border-b border-neutral-800 px-5 py-4">
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <p className="mt-1 text-xs text-neutral-500">{note}</p>
      </header>
      <div className="divide-y divide-neutral-800">{children}</div>
    </section>
  );
}

/** The clean-up rules found for a file (D3.4), each with what it would change. */
export function CleanupCard({
  columns,
  rows,
  rowRules,
  onColumn,
  onRows,
}: {
  columns: CleanupColumn[];
  rows: RowCleanupFindings;
  rowRules: RowCleanup;
  onColumn: (sourceField: string, patch: { cleanup: ColumnCleanup; type?: ColumnType }) => void;
  onRows: (patch: RowCleanup) => void;
}) {
  const options: React.ReactNode[] = [];
  if (rows.totals) {
    options.push(
      <Option
        key="totals"
        checked={!!rowRules.totals}
        onChange={(totals) => onRows({ totals })}
        title={`Leave out ${count(rows.totals.count, 'total row', 'total rows')}`}
        detail={`Adding these to the other rows would count everything twice${examples(rows.totals)}.`}
      />,
    );
  }
  if (rows.duplicates) {
    options.push(
      <Option
        key="duplicates"
        checked={!!rowRules.duplicates}
        onChange={(duplicates) => onRows({ duplicates })}
        title={`Leave out ${count(rows.duplicates.count, 'repeated row', 'repeated rows')}`}
        detail="The same as an earlier row in every column. Keep them if two records can really be identical."
      />,
    );
  }
  for (const c of columns) {
    const { blanks, numbers, merge } = c.found;
    const set = (patch: ColumnCleanup, type?: ColumnType) => onColumn(c.sourceField, { cleanup: { ...c.cleanup, ...patch }, ...(type ? { type } : {}) });
    if (blanks) {
      options.push(
        <Option
          key={`${c.sourceField}:blanks`}
          checked={!!c.cleanup.blanks}
          onChange={(on) => set({ blanks: on })}
          title={`${c.label}: read ${count(blanks.count, 'cell', 'cells')} as empty`}
          detail={`Written as ${blanks.examples.join(', ')}.`}
        />,
      );
    }
    if (numbers && (c.type === 'number' || c.type === 'string')) {
      options.push(
        <Option
          key={`${c.sourceField}:numbers`}
          checked={!!c.cleanup.numbers && c.type === 'number'}
          onChange={(on) => set({ numbers: on }, on ? 'number' : 'string')}
          title={`${c.label}: read ${count(numbers.count, 'cell', 'cells')} as ${numbers.count === 1 ? 'a number' : 'numbers'}`}
          detail={`Written as ${numbers.examples.join(', ')}. Turned off, the column is imported as text.`}
        />,
      );
    }
    if (merge && (c.type === 'enum' || c.type === 'string')) {
      options.push(
        <Option
          key={`${c.sourceField}:merge`}
          checked={!!c.cleanup.merge}
          onChange={(on) => set({ merge: on })}
          title={`${c.label}: use one spelling for ${count(merge.count, 'cell', 'cells')}`}
          detail={`${merge.examples.join(', ')}.`}
        />,
      );
    }
  }
  if (!options.length) return null;
  return (
    <Card title="Clean-up" note="Found by checking the file against fixed rules, not by AI. Your file is not changed.">
      {options}
    </Card>
  );
}

/** Datasets the file seems to match (D3.4). */
export function LinksCard({
  links,
  onToggle,
}: {
  links: Array<DatasetDraftLink & { id: string; label: string; on: boolean }>;
  onToggle: (id: string, on: boolean) => void;
}) {
  if (!links.length) return null;
  return (
    <Card title="Links to your other data" note="A link lets a card on one dataset use fields from the other. You can remove it later in Settings.">
      {links.map((l) => (
        <Option
          key={l.id}
          checked={l.on}
          onChange={(on) => onToggle(l.id, on)}
          title={`Link ${l.label} to ${l.fieldLabel} in ${l.dataset}`}
          detail={`${l.matchPercent}% of records have a match.`}
        />
      ))}
    </Card>
  );
}
