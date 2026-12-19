import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasAuthenticator } from '@koora/agent';
import { getPlatformAccess } from '@/lib/platform';
import { TwoFactorGate } from '@/components/admin/TwoFactorGate';
import { ConsoleNav } from '@/components/admin/ConsoleNav';

export const metadata: Metadata = { title: 'Console', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * The Koora admin console (O5), for staff with a platform role who have entered
 * an authenticator code (O4). Everyone else gets a 404. Without a support grant it
 * shows metadata and counts only.
 */
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const access = await getPlatformAccess();
  if (access.decision === 'signed_out') redirect('/sign-in');
  if (access.decision === 'no_role') notFound();
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-200 [color-scheme:dark]">
      {access.decision === 'allowed' ? (
        <>
          <ConsoleNav name={access.user.name ?? access.user.email} role={access.user.platformRole} />
          <div className="mx-auto max-w-[1440px] px-6 py-8">{children}</div>
        </>
      ) : (
        <TwoFactorGate email={access.staff.email} isSetUp={await hasAuthenticator(access.staff.id)} />
      )}
    </div>
  );
}
