import Link from 'next/link';
import { prisma } from '@koora/db';
import {
  ACTIVATION_STEPS,
  formatDuration,
  loadActivation,
  msToFirstDashboard,
  summariseActivation,
} from '@/lib/activation';
import { stuckByStage } from '@koora/agent';
import { consoleUser } from '@/lib/console';

export const dynamic = 'force-dynamic';

const RECENT_ORGS = 50;

function formatDate(date: Date | undefined): string {
  if (!date) return '—';
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`;
}

/**
 * Activation funnel across every organisation (F1.7), with the organisations stuck at each
 * step (O5). Koora staff only (O4): anyone else gets a 404.
 */
export default async function ActivationAdminPage() {
  await consoleUser();
  const [orgs, stuck] = await Promise.all([loadActivation(prisma), stuckByStage()]);
  const summary = summariseActivation(orgs);
  const recent = orgs.slice(0, RECENT_ORGS);

  return (
    <main className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold text-white">Activation</h1>
        <p className="mt-1 text-sm text-neutral-400">
          How far new organisations get, from sign-up to a dashboard with data. Times are medians
          from sign-up, among organisations that reached the step. Source: the ActivationEvent table.
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6">
          <p className="text-sm text-neutral-400">Organisations signed up</p>
          <p className="mt-2 text-3xl font-semibold text-white">{summary.organisations}</p>
        </div>
        <div className="rounded-2xl border border-neutral-800 bg-neutral-900 p-6">
          <p className="text-sm text-neutral-400">Median time to first dashboard</p>
          <p className="mt-2 text-3xl font-semibold text-teal-400">
            {formatDuration(summary.medianMsToFirstDashboard)}
          </p>
          <p className="mt-1 text-sm text-neutral-400">
            {summary.timed === 0
              ? 'No organisation that signed up since 13 Dec 2026 has reached one yet.'
              : `${summary.withinTarget} of ${summary.timed} got there within 10 minutes, the aim.`}
          </p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold text-white">Funnel</h2>
        <div className="overflow-x-auto rounded-2xl border border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
            <thead className="bg-neutral-900 text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">Step</th>
                <th className="px-4 py-3 text-right font-medium">Reached</th>
                <th className="px-4 py-3 text-right font-medium">From previous step</th>
                <th className="px-4 py-3 text-right font-medium">Dropped off</th>
                <th className="px-4 py-3 text-right font-medium">Median time from sign-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800 text-neutral-200">
              {summary.steps.map((s) => (
                <tr key={s.step}>
                  <td className="px-4 py-3">{s.label}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.reached}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{percent(s.conversion)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{s.droppedOff}</td>
                  <td className="px-4 py-3 text-right">{formatDuration(s.medianMsFromSignUp)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Each step counts only organisations that also reached every step before it. Dashboard
          views before 12 Dec 2026 were not recorded, so organisations that signed up before 13 Dec
          are left out of the time to a first dashboard.
        </p>
      </section>

      <section>
        <h2 className="mb-1 text-lg font-semibold text-white">Stuck</h2>
        <p className="mb-3 text-sm text-neutral-400">
          Organisations whose furthest step is this one, longest waiting first.
        </p>
        <div className="grid gap-4 md:grid-cols-3">
          {ACTIVATION_STEPS.slice(0, 3).map((s) => (
            <div key={s.step} className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
              <p className="text-sm font-medium text-white">
                {s.label} <span className="text-neutral-500">({stuck[s.step].length})</span>
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {stuck[s.step].slice(0, 15).map((o) => (
                  <li key={o.id} className="flex justify-between gap-2">
                    <Link href={`/admin/organisations/${o.id}`} className="truncate text-teal-300 hover:underline">
                      {o.name}
                    </Link>
                    <span className="shrink-0 text-xs text-neutral-500">since {formatDate(o.since)}</span>
                  </li>
                ))}
                {stuck[s.step].length === 0 && <li className="text-neutral-500">None</li>}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold text-white">
          Recent organisations <span className="text-sm font-normal text-neutral-500">(UTC)</span>
        </h2>
        <div className="overflow-x-auto rounded-2xl border border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-800 text-left text-sm">
            <thead className="bg-neutral-900 text-neutral-400">
              <tr>
                <th className="px-4 py-3 font-medium">Organisation</th>
                {ACTIVATION_STEPS.map((s) => (
                  <th key={s.step} className="px-4 py-3 font-medium">
                    {s.label}
                  </th>
                ))}
                <th className="px-4 py-3 text-right font-medium">Sign-up to first dashboard</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800 text-neutral-200">
              {recent.map((o) => (
                <tr key={o.organisationId}>
                  <td className="px-4 py-3">
                    <Link href={`/admin/organisations/${o.organisationId}`} className="text-teal-300 hover:underline">
                      {o.name}
                    </Link>
                  </td>
                  {ACTIVATION_STEPS.map((s) => (
                    <td key={s.step} className="whitespace-nowrap px-4 py-3 text-neutral-400">
                      {formatDate(o.reached[s.step])}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-4 py-3 text-right">{formatDuration(msToFirstDashboard(o.reached))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
