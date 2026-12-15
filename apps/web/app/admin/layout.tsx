import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getPlatformAccess } from '@/lib/platform';
import { TwoFactorRequired } from '@/components/admin/TwoFactorRequired';
import { ConsoleNav } from '@/components/admin/ConsoleNav';

export const metadata: Metadata = { title: 'Console', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * The Koora admin console (O5), for staff with a platform role and two-step
 * verification (O4). Everyone else gets a 404. Without a support grant it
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
        <TwoFactorRequired />
      )}
    </div>
  );
}
