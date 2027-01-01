import Link from 'next/link';
import type { ImportRow } from '@/lib/importHistory';
import { DEFAULT_DATE_PREFS, formatDateTime, type DatePrefs } from '@/lib/dates';

const TONE: Record<ImportRow['tone'], string> = {
  good: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
  bad: 'bg-red-500/15 text-red-400 ring-red-500/30',
  waiting: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
  busy: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
  off: 'bg-neutral-500/15 text-neutral-400 ring-neutral-500/30',
};

export function ImportsList({ imports, datePrefs = DEFAULT_DATE_PREFS }: { imports: ImportRow[]; datePrefs?: DatePrefs }) {
  const when = (date: Date) => formatDateTime(date, datePrefs, 'medium');
  if (imports.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-neutral-800 p-10 text-center">
        <p className="text-sm font-medium text-neutral-200">No imports yet</p>
        <p className="mt-1 text-sm text-neutral-400">
          Upload a file or connect a tool in{' '}
          <Link href="/data-sources" className="text-teal-400 hover:text-teal-300">
            Data Sources
          </Link>{' '}
          and each import will be listed here.
        </p>
      </div>
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900/60">
      <table className="min-w-full text-left text-sm">
        <thead className="border-b border-neutral-800 text-xs text-neutral-400">
          <tr>
            <th className="px-4 py-3 font-medium">Import</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3 text-right font-medium">Rows imported</th>
            <th className="px-4 py-3 font-medium">Started</th>
            <th className="px-4 py-3">
              <span className="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {imports.map((run) => (
            <tr key={run.id}>
              <td className="max-w-[10rem] px-4 py-3 sm:max-w-xs">
                <p className="truncate font-medium text-neutral-100" title={run.name}>
                  {run.name}
                </p>
                <p className="truncate text-xs text-neutral-500">
                  {run.isUpload ? 'File upload' : 'Sync'}
                  {run.sourceName !== run.name && ` · ${run.sourceName}`}
                </p>
              </td>
              <td className="px-4 py-3">
                <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${TONE[run.tone]}`}>
                  {run.label}
                </span>
              </td>
              <td className="px-4 py-3 text-right tabular-nums text-neutral-200">
                {run.rowsImported === null ? '—' : run.rowsImported.toLocaleString('en-GB')}
                {run.rowsFailed > 0 && (
                  <span className="block text-xs text-red-400">{run.rowsFailed.toLocaleString('en-GB')} failed</span>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-neutral-400">{when(run.createdAt)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                <Link href={run.href} className="text-xs text-teal-400 hover:text-teal-300">
                  {run.action} →
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
