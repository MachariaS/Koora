'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';

/** Switches a report to another month or quarter. */
export function PeriodPicker({ reportKey, label, value, periods }: { reportKey: string; label: string; value: string; periods: Array<{ key: string; label: string }> }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="flex items-center gap-2 text-xs text-neutral-400">
      {label}
      <select
        value={value}
        disabled={pending}
        onChange={(e) => {
          const period = e.target.value;
          startTransition(() => router.push(`/reports/${reportKey}?period=${period}`));
        }}
        className="h-[38px] rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-200 [color-scheme:dark] hover:border-neutral-700 focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:opacity-60"
      >
        {periods.map((p) => (
          <option key={p.key} value={p.key}>{p.label}</option>
        ))}
      </select>
    </label>
  );
}

/** Opens the print dialog once the charts have drawn. */
export function AutoPrint() {
  useEffect(() => {
    const timer = window.setTimeout(() => window.print(), 1800);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
