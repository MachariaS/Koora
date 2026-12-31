import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { memberOfOrganisation, prisma } from '@koora/db';
import { getReportRun, undelivered } from '@koora/agent';
import { ReportView } from '@/components/reports/ReportView';
import { RunDelivery, RunReview } from '@/components/reports/RunReview';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate } from '@/lib/dates';

export const metadata: Metadata = { title: 'Report' };


/** One prepared report, with its figures frozen. Everyone may read a sent one; only Owners and Admins a draft. */
export default async function ReportRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true, role: true } });
  if (!user?.organisationId) redirect('/dashboard');
  const { organisationId } = user;
  const datePrefs = await getDatePrefs(organisationId);
  const date = (d: Date) => formatDate(d, datePrefs, 'long');
  const manager = user.role === 'OWNER' || user.role === 'ADMIN';

  const found = await getReportRun(organisationId, (await params).id);
  if (!found || (found.run.status !== 'SENT' && !manager)) notFound();
  const { run, report } = found;

  const organisation = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { name: true } });
  const members = run.status === 'DRAFT' ? await prisma.user.findMany({ where: memberOfOrganisation(organisationId), select: { email: true, name: true }, orderBy: { email: 'asc' } }) : [];
  const waiting = undelivered(run).length;

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/reports" className="text-xs font-medium text-neutral-500 hover:text-neutral-200">← All reports</Link>
          <p className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">{organisation?.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">{run.title}</h1>
          <p className="mt-1 text-sm text-neutral-400">
            {run.periodLabel} · Figures as of {date(report.builtAt)}
            {run.sentAt ? ` · Sent ${date(run.sentAt)}` : ''}
            {run.approvedByLabel ? ` · ${run.approvedByLabel === 'Sent automatically' ? run.approvedByLabel : `Approved by ${run.approvedByLabel}`}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href={`/reports/${run.reportKey}?period=${run.periodKey}`} className="flex h-[38px] items-center rounded-xl border border-neutral-700 px-4 text-xs font-medium text-neutral-200 hover:border-neutral-600">See it with today’s data</Link>
          <a href={`/api/reports/runs/${run.id}/pdf`} className="flex h-[38px] items-center rounded-xl border border-neutral-700 px-4 text-xs font-medium text-neutral-200 hover:border-neutral-600">Download PDF</a>
        </div>
      </header>
      {/* Keyed by revision, so the form starts again from what was saved. */}
      {run.status === 'DRAFT' && <RunReview key={run.revision} run={run} members={members} />}
      {run.status !== 'DRAFT' && manager && (run.status === 'APPROVED' || waiting > 0) && <RunDelivery run={run} waiting={waiting} />}
      <ReportView report={report} commentary={run.commentary} hidden={run.hiddenSections} frozenAt={report.builtAt} datePrefs={datePrefs} />
    </main>
  );
}
