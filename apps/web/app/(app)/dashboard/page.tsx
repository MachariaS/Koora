import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { prisma, recordActivation } from '@koora/db';
import { getHeadcountByDepartment } from '@koora/analytics';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import type { FilterValues } from '@/components/analytics/FilterBar';
import type { LayoutConfig } from '@/lib/widgets/registry';

// ── Helpers ───────────────────────────────────────────────────────────────────

function toIso(d: Date): string {
  return d.toISOString().split('T')[0];
}

function parseDate(value: string | null, fallbackDays: number): Date {
  if (value) {
    const d = new Date(value);
    if (!isNaN(d.getTime())) return d;
  }
  const d = new Date();
  d.setDate(d.getDate() - fallbackDays);
  return d;
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true, role: true },
  });

  if (!user?.organisationId) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-4">
        <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-8 text-center">
          {/* Icon */}
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-xl border border-teal-500/20 bg-teal-500/10">
            <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7 text-teal-400" aria-hidden="true">
              <path d="M3 12h4M17 12h4M12 3v4M12 17v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </div>

          <h2 className="text-lg font-semibold text-white">No data connected yet</h2>
          <p className="mt-2 text-sm leading-relaxed text-neutral-500">
            Connect a data source — upload a CSV or link Greenhouse, BambooHR, or Google Sheets
            — and your analytics canvas will be ready instantly.
          </p>

          {/* Steps */}
          <ol className="mt-6 space-y-3 text-left">
            {[
              { n: '1', text: 'Go to Data Sources and connect your first source' },
              { n: '2', text: 'Review the AI-suggested field mappings' },
              { n: '3', text: 'Confirm and your dashboard populates automatically' },
            ].map((step) => (
              <li key={step.n} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-teal-500/30 bg-teal-500/10 text-[10px] font-bold text-teal-400">
                  {step.n}
                </span>
                <span className="text-sm text-neutral-400">{step.text}</span>
              </li>
            ))}
          </ol>

          <a
            href="/data-sources"
            className="mt-7 inline-flex w-full items-center justify-center gap-2 rounded-full bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-500"
          >
            Connect a data source
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M2 7h10M7 2l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </div>
      </main>
    );
  }

  const { organisationId } = user;
  const sp = await searchParams;

  const fromDate = parseDate(typeof sp.from === 'string' ? sp.from : null, 90);
  const toDate = parseDate(typeof sp.to === 'string' ? sp.to : null, 0);
  const months = Math.max(1, Math.min(24, Number(sp.months ?? 12)));
  const department = typeof sp.department === 'string' ? sp.department : undefined;

  const requestedLayoutId = typeof sp.layout === 'string' ? sp.layout : null;
  const viewer = user.role === 'VIEWER';

  // Fetch the active layout, the sidebar list of dashboards, and departments
  // for the filter bar — all in parallel.
  // Other organisations this person manages, to copy the dashboard to (F4.2).
  const copyTargets = (
    await prisma.membership.findMany({
      where: { userId: user.id, role: { in: ['OWNER', 'ADMIN'] }, organisationId: { not: organisationId } },
      select: { organisationId: true, organisation: { select: { name: true } } },
      orderBy: { organisation: { name: 'asc' } },
    })
  ).map((m) => ({ id: m.organisationId, name: m.organisation.name }));

  const [savedLayout, sidebarLayouts, deptBreakdown] = await Promise.all([
    (async () => {
      if (requestedLayoutId) {
        const requested = await prisma.dashboardLayout.findUnique({ where: { id: requestedLayoutId } });
        if (requested && requested.organisationId === organisationId) return requested;
      }
      // A Viewer (O3) builds none of their own, so they open the organisation's latest.
      const own = await prisma.dashboardLayout.findFirst({
        where: viewer ? { organisationId } : { createdByUserId: user.id, organisationId },
        orderBy: { updatedAt: 'desc' },
      });
      return own ?? prisma.dashboardLayout.findFirst({
        where: { organisationId, isDefault: true },
        orderBy: { updatedAt: 'desc' },
      });
    })(),
    (async () => {
      // A Viewer sees every dashboard in the organisation, read-only.
      let layouts = await prisma.dashboardLayout.findMany({
        where: viewer ? { organisationId } : { createdByUserId: user.id, organisationId },
        select: { id: true, name: true, isDefault: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
      });
      if (layouts.length === 0) {
        layouts = await prisma.dashboardLayout.findMany({
          where: { organisationId, isDefault: true },
          select: { id: true, name: true, isDefault: true, updatedAt: true },
          orderBy: { createdAt: 'asc' },
        });
      }
      return layouts;
    })(),
    // Fetch departments for FilterBar
    getHeadcountByDepartment(organisationId),
  ]);

  const initialFilters: FilterValues = {
    preset: '90d',
    from: toIso(fromDate),
    to: toIso(toDate),
    departments: department ? [department] : [],
    months,
  };

  // Activation counts the first view of a dashboard with data behind it, not the empty state
  // every new user lands on after sign-up.
  if (deptBreakdown.length > 0) {
    await recordActivation(prisma, organisationId, 'DASHBOARD_VIEWED');
  }

  const departments = deptBreakdown.map((d) => d.department);
  const layoutId = savedLayout?.id ?? null;
  const initialLayout = savedLayout ? (savedLayout.layoutConfig as unknown as LayoutConfig) : null;

  return (
    <main>
      <DashboardShell
        // Remount per dashboard: the shell seeds its state from these props.
        key={layoutId ?? 'new'}
        initialLayout={initialLayout}
        layoutId={layoutId}
        initialFilters={initialFilters}
        departments={departments}
        organisationId={organisationId}
        updatedAt={new Date().toISOString()}
        layouts={sidebarLayouts.map((l) => ({ ...l, updatedAt: l.updatedAt.toISOString() }))}
        canShare={user.role === 'OWNER' || user.role === 'ADMIN'}
        canEdit={!viewer}
        copyTargets={copyTargets}
      />
    </main>
  );
}
