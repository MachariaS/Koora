import type { Metadata } from 'next';
import { auth, currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { Nav } from '@/components/nav';
import { DatePrefsProvider } from '@/components/DatePrefsProvider';
import { getDatePrefs } from '@/lib/datePrefs';
import { formatDateTime } from '@/lib/dates';
import { prisma, recordAudit } from '@koora/db';
import { acceptInvite, activeAnnouncements, activeSupportGrant } from '@koora/agent';

// Signed-in pages hold customer data: keep them out of search even if a link leaks.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  // Ensure a DB User record exists for this Clerk user, and that it belongs to
  // an organisation (by invite, or else through the sign-up wizard). The Clerk webhook handles user creation in production, but
  // in local dev the webhook can't reach localhost so we create the row here on
  // first visit.
  // - findUnique first: avoids calling currentUser() (a Clerk network round-trip) on every render.
  // - upsert + catch P2002: handles the concurrent-request race condition where two
  //   requests both see null and both attempt the insert at the same time.
  let user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { id: true, organisationId: true },
  });

  if (!user || !user.organisationId) {
    const clerkUser = await currentUser();
    const email = clerkUser?.emailAddresses[0]?.emailAddress ?? '';
    const name = [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(' ') || null;

    if (!user) {
      try {
        user = await prisma.user.create({
          data: { clerkId: userId, email, name },
          select: { id: true, organisationId: true },
        });
      } catch (e) {
        // P2002 = unique constraint — another concurrent request already created the row.
        if ((e as { code?: string }).code !== 'P2002') throw e;
        user = await prisma.user.findUniqueOrThrow({
          where: { clerkId: userId },
          select: { id: true, organisationId: true },
        });
      }
    }

    // An invite to a verified email address joins its organisation (F3.6).
    if (!user.organisationId) {
      const verified = (clerkUser?.emailAddresses ?? [])
        .filter((e) => e.verification?.status === 'verified')
        .map((e) => e.emailAddress);
      const joined = await acceptInvite(user.id, verified);
      if (joined) {
        user = { ...user, organisationId: joined };
        await recordAudit(prisma, { organisationId: joined, userId: user.id, action: 'team.invite_accept' });
      }
    }

    // Everyone else names their organisation in the sign-up wizard (O1).
    if (!user.organisationId) redirect('/onboarding');
  }

  // Banners from Koora staff (O5). A failure here never blocks the app.
  const [announcements, supportGrant, datePrefs] = await Promise.all([
    activeAnnouncements(user.organisationId).catch(() => []),
    // Everyone in the organisation sees when Koora Support has access (O6).
    activeSupportGrant(user.organisationId).catch(() => null),
    getDatePrefs(user.organisationId),
  ]);

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-200 [color-scheme:dark]">
      {/* Soft brand glow behind the top of every app page */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 print:hidden bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(45,212,191,0.07),transparent)]"
      />
      <div className="print:hidden">
        <Nav />
        {announcements.map((a) => (
          <div
            key={a.id}
            role={a.tone === 'WARNING' ? 'alert' : 'status'}
            className={`relative border-b px-6 py-2 text-center text-sm ${
              a.tone === 'WARNING' ? 'border-amber-800 bg-amber-950/60 text-amber-200' : 'border-teal-900 bg-teal-950/50 text-teal-100'
            }`}
          >
            {a.message}
          </div>
        ))}
        {supportGrant && (
          <div role="status" className="relative border-b border-amber-800 bg-amber-950/60 px-6 py-2 text-center text-sm text-amber-200">
            Koora Support is viewing this organisation. Access ends on{' '}
            {formatDateTime(supportGrant.expiresAt, datePrefs, 'medium')}.
          </div>
        )}
      </div>
      <div className="relative mx-auto max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
        <DatePrefsProvider prefs={datePrefs}>{children}</DatePrefsProvider>
      </div>
    </div>
  );
}
