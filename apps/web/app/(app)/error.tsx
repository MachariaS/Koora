'use client';

import { useEffect } from 'react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-8 text-center">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-xl border border-red-500/20 bg-red-500/10">
          <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7 text-red-400" aria-hidden="true">
            <path d="M12 9v4M12 17h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </div>

        <h2 className="text-lg font-semibold text-white">Something went wrong</h2>
        <p className="mt-2 text-sm leading-relaxed text-neutral-500">
          An unexpected error occurred while loading this page. You can try again, or head back
          to the dashboard.
        </p>

        <div className="mt-7 flex items-center justify-center gap-3">
          <button
            onClick={reset}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-500"
          >
            Try again
          </button>
          <a
            href="/dashboard"
            className="inline-flex items-center justify-center gap-2 rounded-full border border-neutral-700 px-6 py-2.5 text-sm font-semibold text-neutral-300 transition hover:border-neutral-600 hover:text-white"
          >
            Go to dashboard
          </a>
        </div>
      </div>
    </main>
  );
}
