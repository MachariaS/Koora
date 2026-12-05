import { auth, currentUser } from '@clerk/nextjs/server';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { Nav } from '@/components/nav';
import { prisma } from '@koora/db';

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
      await prisma.user.update({ where: { id: user.id }, data: { organisationId: org.id, role: 'OWNER' } });
    }
  }

  return (
    <div className="min-h-screen bg-neutral-950">
      <div className="mx-auto max-w-7xl px-6 py-8">
        <header className="mb-6 flex items-center justify-between">
          <Image src="/logo-dark.svg" alt="Koora" width={83} height={18} priority />
        </header>
        <Nav />
        {children}
      </div>
    </div>
  );
}
