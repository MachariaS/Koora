import Link from 'next/link';
import { SITE_URL } from '@/lib/site';

/** Shown to Koora staff who have a platform role but haven't turned on two-step verification (O4). */
export function TwoFactorRequired() {
  return (
    <main className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-xl font-semibold text-white">Turn on two-step verification</h1>
      <p className="mt-3 text-sm text-neutral-400">
        The Koora console needs two-step verification on your account. Turn it on in your profile,
        then come back to this page.
      </p>
      <Link
        href={`${SITE_URL}/profile`}
        className="mt-6 inline-block rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-teal-400"
      >
        Open your profile
      </Link>
    </main>
  );
}
