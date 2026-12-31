import { auth } from '@clerk/nextjs/server';
import { notFound, redirect } from 'next/navigation';
import { accessForRole } from '@koora/analytics';
import { prisma } from '@koora/db';
import { audit } from '@/lib/audit';
import { StaticDashboard } from '@/components/dashboard/StaticDashboard';
import { PrintButton } from '@/components/dashboard/PrintButton';
import type { LayoutConfig } from '@/lib/widgets/registry';
import { filterLabels } from '@/lib/filterFields';
import { describeFilters, filtersFromQuery } from '@/lib/widgets/query';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDate } from '@/lib/dates';

// PDF export (F4.3): one saved dashboard drawn without editing, which opens the
// print dialog once every widget has loaded. The numbers are read with the
// signed-in person's own access, as on the dashboard.

export default async function DashboardPrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true, role: true } });
  if (!user?.organisationId) notFound();

  const sp = await searchParams;
  const layoutId = typeof sp.layout === 'string' ? sp.layout : null;
  if (!layoutId) notFound();
  const [layout, organisation] = await Promise.all([
    prisma.dashboardLayout.findUnique({ where: { id: layoutId }, select: { id: true, name: true, organisationId: true, layoutConfig: true } }),
    prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } }),
  ]);
  if (!layout || layout.organisationId !== user.organisationId) notFound();
  // Opening this page is the export; reloads within 10 minutes count once.
  await audit(
    { id: user.id, organisationId: user.organisationId },
    'dashboard.export_pdf',
    { type: 'dashboard', id: layout.id, label: layout.name },
    undefined,
    { dedupeMinutes: 10 },
  );

  const filters = filtersFromQuery(sp);
  const labels = await filterLabels(user.organisationId, filters.filters, accessForRole(user.role));
  const widgets = (layout.layoutConfig as unknown as LayoutConfig | null)?.widgets ?? [];
  const printedOn = formatDate(new Date(), await getDatePrefs(user.organisationId), 'long');

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-teal-400">{organisation?.name}</p>
          <h1 className="mt-1 text-2xl font-semibold text-white">{layout.name}</h1>
          <p className="mt-1 text-sm text-neutral-400">
            {describeFilters(filters, labels)} · Exported {printedOn} from Koora
          </p>
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <p className="text-xs text-neutral-500">The print dialog opens once every widget has loaded.</p>
          <PrintButton />
        </div>
      </header>
      <StaticDashboard widgets={widgets} filters={filters} layoutId={layout.id} autoPrint />
    </main>
  );
}
