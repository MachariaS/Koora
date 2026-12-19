import type { Metadata } from 'next';
import Link from 'next/link';
import { REPORT_KEYS, REPORTS, latestCompletePeriod } from '@koora/analytics';

export const metadata: Metadata = { title: 'Reports' };
// "Latest" depends on today's date.
export const dynamic = 'force-dynamic';

export default function ReportsPage() {
  return (
    <main className="space-y-6">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">People analytics</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">Reports</h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-400">
          Ready-made reports for a month or a quarter, built from your data when you open them. Save any of them as a PDF.
        </p>
      </header>
      <ul className="grid gap-4 md:grid-cols-2">
        {REPORT_KEYS.map((key) => {
          const report = REPORTS[key];
          return (
            <li key={key}>
              <Link
                href={`/reports/${key}`}
                className="flex h-full flex-col rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-6 transition hover:border-teal-500/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
              >
                <h2 className="text-base font-semibold text-white">{report.title}</h2>
                <p className="mt-1 flex-1 text-sm leading-relaxed text-neutral-400">{report.description}</p>
                <p className="mt-4 text-xs font-medium text-teal-400">Open {latestCompletePeriod(report.cadence).label} →</p>
              </Link>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
