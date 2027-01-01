import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { REPORTS, buildReport, hasReportData, isReportKey, latestCompletePeriod, listReportPeriods, parseReportPeriod } from '@koora/analytics';
import { getReportSchedule, wallClock } from '@koora/agent';
import { audit } from '@/lib/audit';
import { PrintButton } from '@/components/dashboard/PrintButton';
import { AutoPrint, PeriodPicker, WeekStartPicker } from '@/components/reports/ReportControls';
import { PreparedBy } from '@/components/reports/parts';
import { PrepareButton, ReportSchedulePanel } from '@/components/reports/ReportSchedulePanel';
import { ReportView } from '@/components/reports/ReportView';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate } from '@/lib/dates';

type Params = Promise<{ key: string }>;

const PICKER = { week: { label: 'Week', periods: 26 }, month: { label: 'Month', periods: 24 }, quarter: { label: 'Quarter', periods: 12 } };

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
  const organisation = await prisma.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { name: true, timezone: true, weekStart: true, managedBy: { select: { name: true, brandLogoUrl: true } } },
  });
  // Weeks and months begin and end where the organisation is, not on the server.
  const at = new Date();
  const now = wallClock(organisation.timezone, at);
  const asked = typeof sp.period === 'string' ? parseReportPeriod(cadence, sp.period, now) : null;
  const period = asked ?? latestCompletePeriod(cadence, now, organisation.weekStart);
  const print = sp.print === '1';

  const report = (await hasReportData(user.organisationId, key)) ? await buildReport(user.organisationId, key, period, now, at) : null;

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

  const periods = listReportPeriods(cadence, PICKER[cadence].periods, now, organisation.weekStart);
  // A link may name an older period than the list goes back to, or a week that starts on another day.
  if (!periods.some((p) => p.key === period.key)) periods.push(period);
  periods.sort((a, b) => b.key.localeCompare(a.key));
  const datePrefs = await getDatePrefs(user.organisationId);
  const builtOn = formatDate(at, datePrefs, 'long');
  const needs = key === 'weekly-hiring' ? { title: 'No hiring data yet', text: 'This report needs your jobs, and your applications and offers if you have them.' } : { title: 'No employee data yet', text: 'This report needs your employee records.' };

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <PreparedBy agency={organisation.managedBy && { name: organisation.managedBy.name, logoUrl: organisation.managedBy.brandLogoUrl }} />
          {!print && (
            <Link href="/reports" className="text-xs font-medium text-neutral-500 hover:text-neutral-200 print:hidden">← All reports</Link>
          )}
          <p className="mt-1 text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">{organisation.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">{definition.title}</h1>
          <p className="mt-1 text-sm text-neutral-400">{period.label} · Built {builtOn} from Koora</p>
        </div>
        {report && (
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            {print ? (
              <PrintButton />
            ) : (
              <>
                <PeriodPicker
                  reportKey={key}
                  label={PICKER[cadence].label}
                  value={period.key}
                  periods={periods.map((p) => ({ key: p.key, label: p.label }))}
                />
                {manager && cadence === 'week' && <WeekStartPicker value={organisation.weekStart} />}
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
      {/* Keyed by the start of the week, which sets the day offered first. */}
      {schedule && <ReportSchedulePanel key={organisation.weekStart} reportKey={key} cadence={cadence} weekStart={organisation.weekStart} initial={schedule} />}
      {report ? (
        <ReportView report={report} datePrefs={datePrefs} />
      ) : (
        <div className="rounded-2xl border border-dashed border-neutral-800 px-6 py-16 text-center">
          <p className="text-lg font-semibold text-white">{needs.title}</p>
          <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">{needs.text} Connect a source or upload a file first.</p>
          <Link href="/data-sources" className="mt-6 inline-flex rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-500">Connect a data source</Link>
        </div>
      )}
      {print && report && <AutoPrint />}
    </main>
  );
}
