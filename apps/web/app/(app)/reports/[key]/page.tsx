import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { REPORTS, buildReport, isReportKey, latestCompletePeriod, listReportPeriods, parseReportPeriod } from '@koora/analytics';
import { getReportSchedule } from '@koora/agent';
import { audit } from '@/lib/audit';
import { PrintButton } from '@/components/dashboard/PrintButton';
import { AutoPrint, PeriodPicker } from '@/components/reports/ReportControls';
import { PrepareButton, ReportSchedulePanel } from '@/components/reports/ReportSchedulePanel';
import { ReportView } from '@/components/reports/ReportView';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate } from '@/lib/dates';

type Params = Promise<{ key: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { key } = await params;
  return { title: isReportKey(key) ? REPORTS[key].title : 'Report' };
}

// Everyone in the organisation may read reports: they hold totals, never names
// or restricted fields. `print=1` is the PDF export.
export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const { key } = await params;
  if (!isReportKey(key)) notFound();
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true, role: true } });
  if (!user?.organisationId) redirect('/dashboard');
  const manager = user.role === 'OWNER' || user.role === 'ADMIN';

  const definition = REPORTS[key];
  const { cadence } = definition;
  const sp = await searchParams;
  const asked = typeof sp.period === 'string' ? parseReportPeriod(cadence, sp.period) : null;
  const period = asked ?? latestCompletePeriod(cadence);
  const print = sp.print === '1';

  const organisation = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } });
  const employees = await prisma.employee.count({ where: { organisationId: user.organisationId } });
  const report = employees ? await buildReport(user.organisationId, key, period) : null;

  const schedule = manager && !print ? await getReportSchedule(user.organisationId, key) : null;

  if (print && report) {
    // Opening the print copy is the export; reloads within 10 minutes count once.
    await audit(
      { id: user.id, organisationId: user.organisationId },
      'report.export_pdf',
      { type: 'report', id: `${key}:${period.key}`, label: `${definition.title}, ${period.label}` },
      undefined,
      { dedupeMinutes: 10 },
    );
  }

  const periods = listReportPeriods(cadence, cadence === 'month' ? 24 : 12);
  // A link may name an older period than the list goes back to.
  if (!periods.some((p) => p.key === period.key)) periods.push(period);
  const datePrefs = await getDatePrefs(user.organisationId);
  const builtOn = formatDate(new Date(), datePrefs, 'long');

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {!print && (
            <Link href="/reports" className="text-xs font-medium text-neutral-500 hover:text-neutral-200 print:hidden">← All reports</Link>
          )}
          <p className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">{organisation?.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">{definition.title}</h1>
          <p className="mt-1 text-sm text-neutral-400">{period.label} · Built {builtOn} from Koora</p>
        </div>
        {report && (
          <div className="flex items-center gap-3 print:hidden">
            {print ? (
              <PrintButton />
            ) : (
              <>
                <PeriodPicker
                  reportKey={key}
                  label={cadence === 'month' ? 'Month' : 'Quarter'}
                  value={period.key}
                  periods={periods.map((p) => ({ key: p.key, label: p.label }))}
                />
                {manager && <PrepareButton reportKey={key} period={period.key} />}
                <a
                  href={`/reports/${key}?period=${period.key}&print=1`}
                  target="_blank"
                  rel="noopener"
                  title="Opens a printable copy; choose Save as PDF in the print dialog"
                  className="flex h-[38px] items-center rounded-xl bg-teal-600 px-3 text-xs font-semibold text-white transition hover:bg-teal-500"
                >
                  Export PDF
                </a>
              </>
            )}
          </div>
        )}
      </header>
      {schedule && <ReportSchedulePanel reportKey={key} cadence={cadence} initial={schedule} />}
      {report ? (
        <ReportView report={report} datePrefs={datePrefs} />
      ) : (
        <div className="rounded-2xl border border-dashed border-neutral-800 px-6 py-16 text-center">
          <p className="text-lg font-semibold text-white">No employee data yet</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">This report needs your employee records. Connect a source or upload a file first.</p>
          <Link href="/data-sources" className="mt-6 inline-flex rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-500">Connect a data source</Link>
        </div>
      )}
      {print && report && <AutoPrint />}
    </main>
  );
}
