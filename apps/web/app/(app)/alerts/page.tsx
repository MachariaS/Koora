import type { Metadata } from 'next';
import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { canEdit, canManage, findAlertElsewhere, listAlerts } from '@koora/agent';
import { AlertsView } from '@/components/alerts/AlertsView';
import { SwitchToReport } from '@/components/reports/ReportControls';

export const metadata: Metadata = { title: 'Alerts' };

/** What stood out on the organisation's dashboards (A1). `?alert=` opens one, as the links in emails do. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true, role: true, organisation: { select: { name: true } } } });
  if (!user?.organisationId) redirect('/dashboard');

  const { alert } = await searchParams;
  const open = typeof alert === 'string' && alert ? alert : undefined;
  const readAt = new Date().toISOString();
  const view = await listAlerts({ id: user.id, organisationId: user.organisationId, role: user.role }, open);

  // A link from an email about one client, opened while working in another.
  const elsewhere = open && !view.alerts.some((a) => a.id === open) ? await findAlertElsewhere(user.id, open) : null;
  if (elsewhere && elsewhere.organisationId !== user.organisationId) {
    return (
      <main className="rounded-2xl border border-dashed border-neutral-800 px-6 py-16 text-center">
        <h1 className="text-lg font-semibold text-white">This alert belongs to {elsewhere.name}</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">You are working in {user.organisation?.name} now.</p>
        <SwitchToReport organisationId={elsewhere.organisationId} name={elsewhere.name} />
      </main>
    );
  }
  return <AlertsView view={view} readAt={readAt} open={open} manager={canManage(user.role)} canCheck={canEdit(user.role)} />;
}
