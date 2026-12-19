'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function WaitingForReady({ importRunId }: { importRunId: string }) {
  const router = useRouter();

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/imports/${importRunId}/status`);
        if (!res.ok) return;
        const data = (await res.json()) as { status: string };
        if (data.status === 'MAPPED_PENDING' || data.status === 'FAILED') {
          clearInterval(interval);
          router.refresh();
        }
      } catch {
        // network blip — keep polling
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [importRunId, router]);

  return (
    <div className="flex items-center gap-3 text-sm text-neutral-400">
      <svg
        className="h-5 w-5 animate-spin text-teal-500"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path
          className="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
        />
      </svg>
      Waiting for column detection to complete…
    </div>
  );
}
