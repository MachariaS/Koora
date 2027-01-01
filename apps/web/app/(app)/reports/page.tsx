import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { listReportRuns, wallClock, type ReportRunView } from '@koora/agent';
import { REPORT_KEYS, REPORTS, latestCompletePeriod } from '@koora/analytics';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate, type DatePrefs } from '@/lib/dates';

export const metadata: Metadata = { title: 'Reports' };
// "Latest" depends on today's date.
export const dynamic = 'force-dynamic';

function Runs({ title, runs, datePrefs }: { title: string; runs: ReportRunView[]; datePrefs: DatePrefs }) {
  const date = (d: Date) => formatDate(d, datePrefs, 'medium');
  return (
    <section>
      <h2 className="text-sm font-semibold text-neutral-100">{title}</h2>
      <ul className="mt-3 divide-y divide-neutral-800/70 rounded-2xl border border-neutral-800/80 bg-neutral-900/70">
        {runs.map((r) => (
          <li key={r.id}>
            <Link href={`/reports/runs/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 hover:bg-neutral-800/40">
              <span className="text-sm text-neutral-200">{r.title}, {r.periodLabel}</span>
              <span className="text-xs text-neutral-500">
                {r.status === 'SENT' ? `Sent ${date(r.sentAt ?? r.createdAt)}` : r.status === 'DRAFT' ? `Prepared ${date(r.createdAt)}` : (r.lastStatus ?? 'Sending')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function ReportsPage() {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true, role: true } });
  if (!user?.organisationId) redirect('/dashboard');
  // Drafts are for the people who can approve them.
  const manager = user.role === 'OWNER' || user.role === 'ADMIN';
  const unsent = manager ? await listReportRuns(user.organisationId, { unsent: true }) : [];
  const sent = await listReportRuns(user.organisationId, { unsent: false });
  const datePrefs = await getDatePrefs(user.organisationId);
  const now = wallClock(datePrefs.timeZone, new Date());
  const organisation = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { weekStart: true } });
  return (
    <main className="space-y-6">
      <header>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">People analytics</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">Reports</h1>
        <p className="mt-1 max-w-2xl text-sm text-neutral-400">
          Ready-made reports for a week, a month or a quarter, built from your data when you open them. Save one as a PDF, or have it prepared and emailed each period.
        </p>
      </header>
      {unsent.length > 0 && <Runs datePrefs={datePrefs} title="Waiting to be sent" runs={unsent} />}
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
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
                <p className="mt-4 text-xs font-medium text-teal-400">Open {latestCompletePeriod(report.cadence, now, organisation?.weekStart).label} →</p>
              </Link>
            </li>
          );
        })}
      </ul>
      {sent.length > 0 && <Runs datePrefs={datePrefs} title="Sent reports" runs={sent} />}
    </main>
  );
}
