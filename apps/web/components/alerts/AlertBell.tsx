'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BellIcon } from './BellIcon';

/** The way to the alerts (A1), with how many came since this person last looked. Asked again on every page. */
export function AlertBell() {
  const pathname = usePathname();
  const active = pathname === '/alerts';
  const [count, setCount] = useState(0);

  useEffect(() => {
    // The page itself marks them as seen.
    if (active) return;
    const controller = new AbortController();
    fetch('/api/alerts', { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<{ new: number }>) : null))
      .then((body) => body && setCount(body.new))
      // Without an answer the last count stays: a bell is not worth an error on every page.
      .catch(() => {});
    return () => controller.abort();
  }, [pathname, active]);

  const shown = active ? 0 : count;
  const label = shown ? `Alerts, ${shown} new` : 'Alerts';
  return (
    <Link
      href="/alerts"
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={`relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition hover:bg-neutral-900/60 hover:text-neutral-200 ${active ? 'bg-neutral-900 text-teal-400' : 'text-neutral-400'}`}
    >
      <BellIcon className="h-[18px] w-[18px]" />
      {shown > 0 && (
        <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-400 px-1 text-[10px] font-bold leading-none text-neutral-950">
          {shown > 9 ? '9+' : shown}
        </span>
      )}
    </Link>
  );
}
