'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { WEEKDAYS } from '@koora/agent/organisationOptions';
import { call, message, PRIMARY } from './shared';

const SELECT = 'h-[38px] rounded-xl border border-neutral-800 bg-neutral-900/80 px-3 text-xs font-medium text-neutral-200 [color-scheme:dark] hover:border-neutral-700 focus:outline-none focus:ring-1 focus:ring-teal-500 disabled:opacity-60';

/** Switches a report to another week, month or quarter. */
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
        className={SELECT}
      >
        {periods.map((p) => (
          <option key={p.key} value={p.key}>{p.label}</option>
        ))}
      </select>
    </label>
  );
}

/** The day the organisation's weeks start on. For Owners and Admins: it changes the report for everyone. */
export function WeekStartPicker({ value }: { value: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <label className="relative flex items-center gap-2 text-xs text-neutral-400" title="For everyone in your organisation. Also in Settings, under Preferences.">
      Weeks start on
      <select
        value={value}
        disabled={busy}
        onChange={async (e) => {
          setBusy(true);
          setError(null);
          try {
            await call('/api/organisation/profile', 'PATCH', { section: 'preferences', data: { weekStart: Number(e.target.value) } });
            // The week on screen may no longer be one, so go to the latest.
            router.push('/reports/weekly-hiring');
            router.refresh();
          } catch (err) {
            setError(message(err));
          } finally {
            setBusy(false);
          }
        }}
        className={SELECT}
      >
        {WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
      </select>
      {error && <span role="alert" className="absolute left-0 top-full z-10 mt-2 w-64 rounded-lg border border-red-900 bg-neutral-950 p-2 text-red-300">{error}</span>}
    </label>
  );
}

/** A report of another organisation the reader is in: works there from now on, and opens it. */
export function SwitchToReport({ organisationId, name }: { organisationId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await call('/api/workspaces/switch', 'POST', { organisationId });
            // A full reload, so every part of the page reads the other organisation.
            window.location.reload();
          } catch (err) {
            setError(message(err));
            setBusy(false);
          }
        }}
        className={`${PRIMARY} mt-6`}
      >
        {busy ? 'Switching…' : `Switch to ${name} and open it`}
      </button>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </>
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
