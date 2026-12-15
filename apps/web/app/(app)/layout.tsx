import type { Metadata } from 'next';
import { auth, currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { Nav } from '@/components/nav';
import { prisma, recordActivation, recordAudit } from '@koora/db';
import { acceptInvite } from '@koora/agent';

// Signed-in pages hold customer data: keep them out of search even if a link leaks.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  // Ensure a DB User record exists for this Clerk user, and that it belongs to
  // an organisation. The Clerk webhook handles user creation in production, but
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

    // Every user needs a home organisation to own data sources, employees, etc.
    // New signups (and accounts created before this flow existed) get one created here.
    if (!user.organisationId) {
      const slug = `org-${userId.replace(/^user_/, '').toLowerCase()}`;
      let org;
      try {
        org = await prisma.organisation.create({
          data: { name: name ? `${name}'s Organisation` : 'My Organisation', slug },
        });
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;
        org = await prisma.organisation.findUniqueOrThrow({ where: { slug } });
      }
      // Conditional, so an invite accepted by a request at the same moment is not overwritten.
      const claimed = await prisma.user.updateMany({ where: { id: user.id, organisationId: null }, data: { organisationId: org.id, role: 'OWNER' } });
      if (claimed.count > 0) {
        await prisma.membership.upsert({
          where: { userId_organisationId: { userId: user.id, organisationId: org.id } },
          create: { userId: user.id, organisationId: org.id, role: 'OWNER' },
          update: {},
        });
      }
      await recordActivation(prisma, org.id, 'SIGNED_UP', org.createdAt);
    }
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-200 [color-scheme:dark]">
      {/* Soft brand glow behind the top of every app page */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 print:hidden bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(45,212,191,0.07),transparent)]"
      />
      <div className="print:hidden">
        <Nav />
      </div>
      <div className="relative mx-auto max-w-[1440px] px-6 py-8">{children}</div>
    </div>
  );
}
