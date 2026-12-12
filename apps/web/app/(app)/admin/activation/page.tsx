import { auth, currentUser } from '@clerk/nextjs/server';
import { notFound, redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import {
  ACTIVATION_STEPS,
  formatDuration,
  isPlatformAdmin,
  loadActivation,
  summariseActivation,
} from '@/lib/activation';

export const dynamic = 'force-dynamic';

const RECENT_ORGS = 50;

function formatDate(date: Date | undefined): string {
  if (!date) return '—';
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`;
}

/**
 * Activation funnel across every organisation (F1.7). Platform admins only: anyone else gets a
 * 404, so the page's existence isn't revealed.
 */
export default async function ActivationAdminPage() {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');

  // Check every email Clerk has verified for this person, plus the one stored in Koora, so a
  // stale or secondary address doesn't lock an admin out.
  const [user, clerkUser] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { email: true } }),
    currentUser(),
  ]);
  const emails = [
    user?.email,
    ...(clerkUser?.emailAddresses ?? [])
      .filter((e) => e.verification?.status === 'verified')
      .map((e) => e.emailAddress),
  ];
  if (!emails.some((email) => isPlatformAdmin(email))) {
    // Counts only, never the addresses, so the cause shows in the logs without exposing anyone.
    const listed = (process.env.PLATFORM_ADMIN_EMAILS ?? '').split(',').filter((e) => e.trim()).length;
    console.warn(
      `[admin] activation page refused: ${listed} admin email(s) configured, ` +
        `${emails.filter(Boolean).length} email(s) checked for this user`,
    );
    notFound();
  }

  const orgs = await loadActivation(prisma);
  const summary = summariseActivation(orgs);
  const recent = orgs.slice(0, RECENT_ORGS);

  return (
    <main className="space-y-8 px-4 py-8">
      <header>
        <h1 className="text-2xl font-semibold text-white">Activation</h1>
        <p className="mt-1 text-sm text-neutral-400">
          How far new organisations get, from sign-up to a dashboard with data. Times are medians
          from sign-up, among organisations that reached the step. Source: the ActivationEvent table.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6">
          <p className="text-sm text-neutral-400">Organisations signed up</p>
          <p className="mt-2 text-3xl font-semibold text-white">{summary.organisations}</p>
        </div>
        <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6">
          <p className="text-sm text-neutral-400">Median time to first dashboard</p>
          <p className="mt-2 text-3xl font-semibold text-teal-400">
            {formatDuration(summary.medianMsToFirstDashboard)}
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold text-white">Funnel</h2>
        <div className="overflow-x-auto rounded-2xl border border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
            <thead className="bg-neutral-900 text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">Step</th>
                <th className="px-4 py-3 text-right font-medium">Reached</th>
                <th className="px-4 py-3 text-right font-medium">From previous step</th>
                <th className="px-4 py-3 text-right font-medium">Dropped off</th>
                <th className="px-4 py-3 text-right font-medium">Median time from sign-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800 text-neutral-200">
              {summary.steps.map((s) => (
                <tr key={s.step}>
                  <td className="px-4 py-3">{s.label}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.reached}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{percent(s.conversion)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.droppedOff}</td>
                  <td className="px-4 py-3 text-right">{formatDuration(s.medianMsFromSignUp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Each step counts only organisations that also reached every step before it. Dashboard
          views before 12 Dec 2026 were not recorded.
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold text-white">
          Recent organisations <span className="text-sm font-normal text-neutral-500">(UTC)</span>
        </h2>
        <div className="overflow-x-auto rounded-2xl border border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
            <thead className="bg-neutral-900 text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">Organisation</th>
                {ACTIVATION_STEPS.map((s) => (
                  <th key={s.step} className="px-4 py-3 font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800 text-neutral-200">
              {recent.map((o) => (
                <tr key={o.organisationId}>
                  <td className="px-4 py-3">{o.name}</td>
                  {ACTIVATION_STEPS.map((s) => (
                    <td key={s.step} className="whitespace-nowrap px-4 py-3 text-neutral-400">
                      {formatDate(o.reached[s.step])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
