'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ReportScheduleView } from '@koora/agent';
import { WEEKDAYS } from '@koora/agent/organisationOptions';
import { call, FIELD, message, PRIMARY, Recipients, SECONDARY } from './shared';

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

/** Prepares the period on screen for sending, and opens the draft. */
export function PrepareButton({ reportKey, period }: { reportKey: string; period: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="relative">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const { run } = await call<{ run: { id: string } }>('/api/reports/runs', 'POST', { reportKey, period });
            router.push(`/reports/runs/${run.id}`);
          } catch (err) {
            setError(message(err));
            setBusy(false);
          }
        }}
        className={SECONDARY}
      >
        {busy ? 'Preparing…' : 'Prepare to send'}
      </button>
      {error && <p role="alert" className="absolute right-0 top-full z-10 mt-2 w-64 rounded-lg border border-red-900 bg-neutral-950 p-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}

/** When a report is prepared, who it goes to, and whether someone approves it first. `weekStart` is the day the organisation's weeks start on. */
export function ReportSchedulePanel({ reportKey, cadence, weekStart, initial }: { reportKey: string; cadence: 'week' | 'month' | 'quarter'; weekStart: number; initial: ReportScheduleView }) {
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zones, setZones] = useState<string[]>([]);
  useEffect(() => setZones(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []), []);

  const day = (v: ReportScheduleView) =>
    cadence === 'week' ? `Every ${WEEKDAYS[v.day - 1]}` : cadence === 'month' ? `On the ${ordinal(v.day)} of each month` : `On the ${ordinal(v.day)} of the month after each quarter ends`;
  const when = (v: ReportScheduleView) =>
    `${day(v)} at ${String(v.hour).padStart(2, '0')}:00, ${v.timezone.replace(/_/g, ' ')}`;

  async function save(next: ReportScheduleView) {
    setBusy(true);
    setError(null);
    try {
      const { enabled, day, hour, timezone, recipients, needsApproval } = next;
      const { schedule } = await call<{ schedule: ReportScheduleView }>(`/api/reports/schedules/${reportKey}`, 'PUT', { enabled, day, hour, timezone, recipients, needsApproval });
      setSaved(schedule);
      setForm(schedule);
      setOpen(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-neutral-800/80 bg-neutral-900/70 p-5 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-100">Schedule</h2>
          <p className="mt-0.5 text-xs text-neutral-400">
            {saved.enabled
              ? `${when(saved)}, to ${saved.recipients.length} ${saved.recipients.length === 1 ? 'person' : 'people'}. ${saved.needsApproval ? 'Someone approves it first.' : 'Sent without review.'}`
              : 'Off. Koora can prepare this report each period and email it.'}
          </p>
          {saved.lastStatus && <p className="mt-0.5 text-xs text-neutral-500">Last time: {saved.lastStatus}</p>}
        </div>
        {!open && (
          <div className="flex gap-2">
            {saved.enabled && <button type="button" disabled={busy} onClick={() => save({ ...saved, enabled: false })} className={SECONDARY}>Turn off</button>}
            <button type="button" onClick={() => { setForm(saved); setOpen(true); }} className={SECONDARY}>{saved.enabled ? 'Change' : 'Set up'}</button>
          </div>
        )}
      </div>
      {open && (
        <form className="mt-5 space-y-5 border-t border-neutral-800 pt-5" onSubmit={(e) => { e.preventDefault(); void save({ ...form, enabled: true }); }}>
          <div className="flex flex-wrap gap-4">
            <label className="text-xs font-medium text-neutral-300">
              {cadence === 'week' ? 'Day of the week' : cadence === 'month' ? 'Day of the month' : 'Day of the month after the quarter'}
              <select value={form.day} onChange={(e) => setForm({ ...form, day: Number(e.target.value) })} className={`${FIELD} mt-2 block h-[38px]`}>
                {cadence === 'week'
                  ? WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)
                  : Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{ordinal(i + 1)}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-neutral-300">
              Time
              <select value={form.hour} onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })} className={`${FIELD} mt-2 block h-[38px]`}>
                {Array.from({ length: 24 }, (_, i) => <option key={i} value={i}>{String(i).padStart(2, '0')}:00</option>)}
              </select>
            </label>
            <label className="text-xs font-medium text-neutral-300">
              Time zone
              <select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className={`${FIELD} mt-2 block h-[38px]`}>
                {[...new Set([form.timezone, ...zones])].map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
          </div>
          {cadence === 'week' && (
            <p className="text-xs text-neutral-500">It covers the last full week, {WEEKDAYS[weekStart - 1]} to {WEEKDAYS[(weekStart + 5) % 7]}. Koora reads your sources on the hour, so leave them time to finish.</p>
          )}
          <Recipients value={form.recipients} members={form.members} onChange={(recipients) => setForm({ ...form, recipients })} />
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-neutral-300">Before it goes out</legend>
            {[
              { value: true, title: 'Someone approves it', text: 'You get an email when the draft is ready. Nothing is sent until an Owner or Admin approves it.' },
              { value: false, title: 'Send it without review', text: 'It goes straight out, with plain commentary written from the numbers and no AI text.' },
            ].map((o) => (
              <label key={o.title} className="flex items-start gap-3 text-sm text-neutral-200">
                <input type="radio" name="approval" checked={form.needsApproval === o.value} onChange={() => setForm({ ...form, needsApproval: o.value })} className="mt-1 accent-teal-500" />
                <span>{o.title}<span className="block text-xs text-neutral-500">{o.text}</span></span>
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" disabled={busy || form.recipients.length === 0} className={PRIMARY}>{busy ? 'Saving…' : 'Save schedule'}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(null); }} className={SECONDARY}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </section>
  );
}
