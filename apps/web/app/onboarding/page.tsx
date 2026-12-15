import type { Metadata } from 'next';
import { auth, currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { prisma } from '@koora/db';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';

export const metadata: Metadata = { title: 'Set up Koora', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * The sign-up wizard (O1). The app layout sends people here when they have no
 * organisation and no invite; anyone already in an organisation goes back to
 * the dashboard.
 */
export default async function OnboardingPage() {
  const { userId: clerkId } = await auth();
  if (!clerkId) redirect('/sign-in');
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true, name: true, email: true } });
  // No row yet, or already placed: the app layout creates the row and checks invites first.
  if (!user || user.organisationId) redirect('/dashboard');
  const clerkUser = await currentUser();
  const name = user.name ?? ([clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(' ') || '');

  return (
    <div className="min-h-screen bg-neutral-950 px-4 py-12 text-neutral-200 [color-scheme:dark]">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_60%_100%_at_50%_0%,rgba(45,212,191,0.07),transparent)]"
      />
      <div className="relative">
        <OnboardingWizard defaultName={name} defaultEmail={user.email} />
      </div>
    </div>
  );
}
