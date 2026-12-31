import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';

// An address Koora does not know (K20): a way back instead of a bare 404.
export const metadata: Metadata = { title: 'Page not found', robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-950 px-6 text-center text-neutral-200 [color-scheme:dark]">
      <Link href="/" aria-label="Koora home" className="mb-10 transition-opacity hover:opacity-80">
        <Image src="/logo-dark.svg" alt="Koora" width={100} height={22} priority />
      </Link>
      <p className="text-sm font-medium text-teal-400">404</p>
      <h1 className="mt-2 text-2xl font-semibold text-white">This page doesn’t exist</h1>
      <p className="mt-2 max-w-sm text-sm text-neutral-400">The link may be old or mistyped. Your dashboards and data are where you left them.</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/dashboard"
          className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
        >
          Go to your dashboard
        </Link>
        <Link href="/" className="rounded-xl px-4 py-2 text-sm font-medium text-neutral-400 transition hover:text-white">
          Koora home
        </Link>
      </div>
    </main>
  );
}
