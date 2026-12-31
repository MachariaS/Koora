'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AskRecords } from './AskRecords';
import type { QualityIssue, QualityIssueKind, QualityReport, QualityRow, ValueMeaning } from '@koora/analytics';
import { useDates } from '@/components/DatePrefsProvider';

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

/** The meanings a value can be given, by field. Mirrors FIELD_VALUES in @koora/db. */
const MEANINGS: Record<ValueMeaning['field'], { label: string; options: Record<string, string> }> = {
  employmentType: {
    label: 'Employment type',
    options: { FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACTOR: 'Contractor', INTERN: 'Intern' },
  },
  status: { label: 'Status', options: { ACTIVE: 'Active', INACTIVE: 'Inactive', ON_LEAVE: 'On leave' } },
};

interface Fixed {
  startDate: string;
  previousStartDate: string | null;
}

export default function DataQualityPage() {
  const dates = useDates();
  const [report, setReport] = useState<QualityReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fixed, setFixed] = useState<Record<string, Fixed>>({});

  const load = useCallback(() => {
    setError(null);
    send<{ report: QualityReport }>('/api/data-quality', 'GET')
      .then((d) => setReport(d.report))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not check your data.'));
  }, []);

  useEffect(load, [load]);

  async function setStartDate(row: QualityRow, startDate: string | null) {
    setError(null);
    try {
      const { employee } = await send<{ employee: { startDate: string | null; previousStartDate: string | null } }>(
        `/api/data-quality/employees/${row.id}`,
        'PATCH',
        { startDate },
      );
      setFixed((f) => {
        const next = { ...f };
        if (employee.startDate) next[row.id] = { startDate: employee.startDate, previousStartDate: employee.previousStartDate };
        else delete next[row.id];
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    }
  }

  /** Saves or removes a meaning, then checks again, as one value can cover many people. */
  async function changeMeaning(url: string, method: string, body?: unknown) {
    setError(null);
    try {
      await send(url, method, body);
      setReport((await send<{ report: QualityReport }>('/api/data-quality', 'GET')).report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    }
  }

  const total = report?.issues.reduce((n, i) => n + i.count, 0) ?? 0;

  return (
    <main className="mx-auto max-w-4xl space-y-8 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-white">Data quality</h1>
          <p className="text-sm text-neutral-400">
            Problems in your data that make your numbers wrong, and how to fix each one.
          </p>
        </div>
        <button
          onClick={load}
          className="shrink-0 rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:border-neutral-600"
        >
          Check again
        </button>
      </div>

      {error && <p className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">{error}</p>}

      <AskRecords />

      {report === null ? (
        !error && <div className="h-40 animate-pulse rounded-xl bg-neutral-900" />
      ) : (
        <>
          <p className="text-sm text-neutral-400">
            {total === 0
              ? `No problems found across ${report.employees} people.`
              : `${total} thing${total === 1 ? '' : 's'} to look at across ${report.employees} people.`}{' '}
            <span className="text-neutral-600">Checked {dates.dateTime(report.checkedAt, 'medium')}.</span>
          </p>
          {report.issues.map((issue) => (
            <IssueCard key={issue.kind} issue={issue} fixed={fixed} onSetStartDate={setStartDate} onSetMeaning={(body) => changeMeaning('/api/data-quality/values', 'POST', body)} />
          ))}
          <MeaningsList meanings={report.meanings} onRemove={(id) => changeMeaning(`/api/data-quality/values/${id}`, 'DELETE')} />
        </>
      )}
    </main>
  );
}

const ROW_ACTION: Partial<Record<QualityIssueKind, string>> = {
  failed_import_rows: 'See failed rows',
  stale_source: 'Open source',
  duplicate_employee: 'Open sources',
  unmapped_value: 'Map columns',
};

function IssueCard(props: {
  issue: QualityIssue;
  fixed: Record<string, Fixed>;
  onSetStartDate: (row: QualityRow, startDate: string | null) => Promise<void>;
  onSetMeaning: (body: { field: string; value: string; meaning: string }) => Promise<void>;
}) {
  const { issue, fixed, onSetStartDate, onSetMeaning } = props;
  const [open, setOpen] = useState(issue.count > 0 && issue.count <= 10);

  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <button onClick={() => setOpen(!open)} className="flex w-full items-start justify-between gap-3 text-left" disabled={issue.count === 0}>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-white">
            {issue.title}{' '}
            <span className={issue.count ? 'text-amber-300' : 'text-emerald-400'}>{issue.count ? issue.count : '✓'}</span>
          </h2>
          <p className="text-xs text-neutral-400">{issue.impact}</p>
          {issue.count > 0 && <p className="text-xs text-neutral-300">Fix: {issue.fix}</p>}
        </div>
        {issue.count > 0 && <span className="text-xs text-neutral-500">{open ? 'Hide' : 'Show'}</span>}
      </button>
      {open && issue.count > 0 && (
        <ul className="mt-3 divide-y divide-neutral-800 border-t border-neutral-800">
          {issue.rows.map((row) => (
            <li key={`${issue.kind}-${row.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm text-neutral-100">{row.label}</p>
                <p className="text-xs text-neutral-500">{row.detail}</p>
              </div>
              {issue.kind === 'missing_start_date' ? (
                <StartDateFix row={row} fixed={fixed[row.id]} onSave={onSetStartDate} />
              ) : row.unread ? (
                <MeaningFix unread={row.unread} onSave={onSetMeaning} />
              ) : row.link ? (
                <Link href={row.link} className="shrink-0 text-xs text-sky-400 hover:text-sky-300">
                  {ROW_ACTION[issue.kind] ?? 'Open'} →
                </Link>
              ) : null}
            </li>
          ))}
          {issue.count > issue.rows.length && (
            <li className="py-2 text-xs text-neutral-500">And {issue.count - issue.rows.length} more.</li>
          )}
        </ul>
      )}
    </section>
  );
}

function MeaningFix(props: {
  unread: NonNullable<QualityRow['unread']>;
  onSave: (body: { field: string; value: string; meaning: string }) => Promise<void>;
}) {
  const { unread, onSave } = props;
  const [meaning, setMeaning] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <span className="flex shrink-0 items-center gap-2">
      <select
        aria-label={`What “${unread.value}” means`}
        value={meaning}
        onChange={(e) => setMeaning(e.target.value)}
        className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs text-neutral-100"
      >
        <option value="">This means…</option>
        {Object.entries(MEANINGS[unread.field].options).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <button
        onClick={async () => {
          setBusy(true);
          await onSave({ ...unread, meaning });
          setBusy(false);
        }}
        disabled={busy || !meaning}
        className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
      >
        Set
      </button>
    </span>
  );
}

function MeaningsList(props: { meanings: ValueMeaning[]; onRemove: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (props.meanings.length === 0) return null;
  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h2 className="text-base font-semibold text-white">What your values mean</h2>
      <p className="mt-1 text-xs text-neutral-400">Used for every source, now and in later syncs. Remove one to go back to leaving the value unread.</p>
      <ul className="mt-3 divide-y divide-neutral-800 border-t border-neutral-800">
        {props.meanings.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="text-sm text-neutral-100">
                “{m.value}” means {MEANINGS[m.field].options[m.meaning] ?? m.meaning}
              </p>
              <p className="text-xs text-neutral-500">
                {MEANINGS[m.field].label} · {m.people} {m.people === 1 ? 'person' : 'people'}
              </p>
            </div>
            <button
              onClick={async () => {
                setBusy(m.id);
                await props.onRemove(m.id);
                setBusy(null);
              }}
              disabled={busy !== null}
              aria-label={`Remove the meaning of “${m.value}”`}
              className="shrink-0 rounded border border-neutral-700 px-2 py-0.5 text-xs text-neutral-300 hover:border-neutral-600 disabled:opacity-50"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StartDateFix(props: {
  row: QualityRow;
  fixed: Fixed | undefined;
  onSave: (row: QualityRow, startDate: string | null) => Promise<void>;
}) {
  const { row, fixed, onSave } = props;
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (startDate: string | null) => {
    setBusy(true);
    await onSave(row, startDate);
    setBusy(false);
  };

  if (fixed) {
    return (
      <span className="flex shrink-0 items-center gap-2 text-xs text-emerald-400">
        Started {fixed.startDate.slice(0, 10)}
        <button
          onClick={() => void run(fixed.previousStartDate)}
          disabled={busy}
          className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:border-neutral-600 disabled:opacity-50"
        >
          Undo
        </button>
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-2">
      <input
        type="date"
        aria-label={`Start date for ${row.label}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs text-neutral-100"
      />
      <button
        onClick={() => void run(value)}
        disabled={busy || !value}
        className="rounded-lg border border-neutral-700 px-2.5 py-1 text-xs text-neutral-200 hover:border-neutral-600 disabled:opacity-50"
      >
        Set
      </button>
    </span>
  );
}
