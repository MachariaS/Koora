'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import type { AlertsPageView } from '@koora/agent';
import { useDates } from '@/components/DatePrefsProvider';
import { call, message, PRIMARY } from '@/components/reports/shared';
import { AlertItem } from './AlertItem';
import { AlertSettings } from './AlertSettings';

interface Props {
  view: AlertsPageView;
  /** When the page was read: what came later stays new. */
  readAt: string;
  /** The alert a link was for, and whether it is still there. */
  open?: string;
  manager: boolean;
  /** A Viewer reads and mutes, but starts no checks. */
  canCheck: boolean;
}

const cardCount = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

/** The alerts of an organisation as one person sees them (A1). */
export function AlertsView({ view, readAt, open, manager, canCheck }: Props) {
  const router = useRouter();
  const dates = useDates();
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was just muted here, so that it can be taken back in the same place. */
  const [muted, setMuted] = useState<Record<string, string>>({});
  const { alerts, lastCheck, lastCheckedAt } = view;

  const unseen = alerts.some((a) => a.isNew);
  useEffect(() => {
    // Seen once they are on screen. If this fails they are simply still new next time.
    if (unseen) void call('/api/alerts', 'PATCH', { seenAt: readAt }).catch(() => {});
  }, [unseen, readAt]);

  async function check() {
    setChecking(true);
    setError(null);
    try {
      await call('/api/alerts/check', 'POST');
      refresh();
    } catch (err) {
      setError(message(err));
    } finally {
      setChecking(false);
    }
  }

  async function mute(id: string, on: boolean) {
    const { labels } = await call<{ labels: string[] }>('/api/alerts/mutes', 'POST', { alert: id, muted: on });
    setMuted((m) => ({ ...m, [id]: on ? labels.join(', ') : '' }));
    refresh();
  }

  const shown = alerts.filter((a) => !a.muted || a.id === open || muted[a.id]);
  const hidden = alerts.filter((a) => !shown.includes(a));
  const missing = Boolean(open) && !alerts.some((a) => a.id === open);

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">People analytics</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">Alerts</h1>
          <p className="mt-2 text-sm leading-relaxed text-neutral-400">
            Every night Koora compares the latest months on your dashboards with the 12 months before, and lists any that stand out.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs text-neutral-500">{lastCheckedAt ? `Last checked ${dates.dateTime(lastCheckedAt, 'medium')}` : 'Not checked yet'}</p>
          {canCheck && (
            <button type="button" disabled={checking || refreshing} onClick={() => void check()} className={PRIMARY}>
              {checking ? 'Checking…' : 'Check now'}
            </button>
          )}
        </div>
      </header>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {missing && (
        <p role="status" className="rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-300">
          The alert you opened is no longer here.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-4" aria-busy={refreshing}>
          {shown.map((alert) =>
            muted[alert.id] && (alert.muted || refreshing) ? (
              <p key={alert.id} role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-800 px-5 py-4 text-sm text-neutral-400">
                <span>Muted for you: {muted[alert.id]}.</span>
                <button type="button" onClick={() => void mute(alert.id, false).catch((err) => setError(message(err)))} className="font-medium text-teal-300 hover:text-teal-200">
                  Undo
                </button>
              </p>
            ) : (
              <AlertItem key={alert.id} alert={alert} opened={alert.id === open} manager={manager} onMute={(on) => mute(alert.id, on)} />
            ),
          )}
          {shown.length === 0 && <Nothing view={view} canCheck={canCheck} />}
          {hidden.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm text-neutral-400 hover:text-neutral-200">
                {hidden.length} muted {hidden.length === 1 ? 'alert' : 'alerts'}
              </summary>
              <div className="mt-4 space-y-4">
                {hidden.map((alert) => (
                  <AlertItem key={alert.id} alert={alert} opened={false} manager={manager} onMute={(on) => mute(alert.id, on)} />
                ))}
              </div>
            </details>
          )}
        </div>

        <aside className="space-y-4">
          <AlertSettings view={view} manager={manager} onChanged={refresh} />
          {lastCheck && lastCheck.cards > 0 && (
            <section className="rounded-2xl border border-neutral-800 bg-neutral-900/40 p-5">
              <h2 className="text-sm font-semibold text-white">What was checked</h2>
              <p className="mt-1 text-sm text-neutral-400">
                {lastCheck.followed === lastCheck.cards ? `All ${cardCount(lastCheck.cards)}` : `${lastCheck.followed} of ${cardCount(lastCheck.cards)}`} on your organisation’s dashboards.
              </p>
              {lastCheck.leftOut.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-neutral-400 hover:text-neutral-200">What could not be, and why</summary>
                  <ul className="mt-3 space-y-3">
                    {lastCheck.leftOut.map(({ title, reason }) => (
                      <li key={`${title}|${reason}`}>
                        <p className="text-neutral-200">{title}</p>
                        <p className="text-xs leading-relaxed text-neutral-500">{reason}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}

/** Says why the list is empty: a quiet month, or nothing to check. */
function Nothing({ view: { lastCheck, alerts }, canCheck }: { view: AlertsPageView; canCheck: boolean }) {
  const [title, text] = !lastCheck
    ? ['Koora has not checked your dashboards yet', canCheck ? 'It will tonight. To see what it finds now, press Check now.' : 'It will tonight.']
    : lastCheck.cards === 0
      ? ['There is nothing to check yet', 'Koora checks the cards on your dashboards. Add some, and it starts tonight.']
      : lastCheck.followed === 0
        ? ['None of your cards can be checked yet', 'The reasons are under “What was checked”. Most cards need a year of history.']
        : alerts.length
          ? ['Nothing else stands out', 'The alerts you muted are below.']
          : ['Nothing stands out', `Koora checked ${cardCount(lastCheck.followed)}, and every month looks like the year before it.`];
  return (
    <div className="rounded-2xl border border-dashed border-neutral-800 px-6 py-14 text-center">
      <p className="text-base font-semibold text-white">{title}</p>
      <p className="mx-auto mt-2 max-w-sm text-sm text-neutral-500">{text}</p>
      {lastCheck?.cards === 0 && (
        <Link href="/dashboard" className="mt-4 inline-block text-sm font-medium text-teal-300 hover:text-teal-200">
          Open your dashboard
        </Link>
      )}
    </div>
  );
}
