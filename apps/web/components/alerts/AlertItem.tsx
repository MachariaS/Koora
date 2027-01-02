'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { AlertView } from '@koora/agent';
import type { FoundRecord } from '@koora/analytics';
import { useDates } from '@/components/DatePrefsProvider';
import { call, message, SECONDARY } from '@/components/reports/shared';
import { alertCardHref } from '@/lib/alertLinks';
import { MonthBars } from './MonthBars';

const SHOWN_CARDS = 3;

interface Props {
  alert: AlertView;
  /** The one a link was for: it comes into view and stands out. */
  opened: boolean;
  /** Owners and Admins can list the records behind it. */
  manager: boolean;
  onMute: (muted: boolean) => Promise<void>;
}

/** One alert: what happened, the year before it, where to look, and how Koora decided. */
export function AlertItem({ alert, opened, manager, onMute }: Props) {
  const dates = useDates();
  const ref = useRef<HTMLElement>(null);
  const [records, setRecords] = useState<{ total: number; rows: FoundRecord[] } | null>(null);
  const [busy, setBusy] = useState<'records' | 'mute' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allCards, setAllCards] = useState(false);

  useEffect(() => {
    if (opened) ref.current?.scrollIntoView({ block: 'center' });
  }, [opened]);

  async function run(what: 'records' | 'mute', action: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(null);
    }
  }

  const cards = allCards ? alert.cards : alert.cards.slice(0, SHOWN_CARDS);
  return (
    <article ref={ref} className={`rounded-2xl border bg-neutral-900/60 p-5 ${opened ? 'border-teal-500/60' : 'border-neutral-800'}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-base font-semibold text-white">
            {alert.title}
            {alert.isNew && !alert.cleared && <span className="ml-2 inline-block rounded-full bg-teal-400 px-2 py-1 align-middle text-[10px] font-bold leading-none text-neutral-950">New</span>}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-neutral-400">{alert.detail}</p>
          {alert.cleared && <p className="mt-2 text-sm text-amber-300">The data has changed since, and this month no longer stands out.</p>}
        </div>
        <MonthBars months={alert.months} format={alert.format} />
      </div>

      {alert.cards.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          {cards.map((card) => (
            <li key={`${card.layoutId}:${card.widgetId}`}>
              <Link href={alertCardHref(alert, card)} className="text-teal-300 underline-offset-2 hover:underline">
                {card.title}
              </Link>
              <span className="text-neutral-500">
                {' '}on {card.dashboard}
                {card.owner && ` (${card.owner})`}
              </span>
            </li>
          ))}
          {alert.cards.length > cards.length && (
            <li>
              <button type="button" onClick={() => setAllCards(true)} className="text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline">
                {alert.cards.length - cards.length} more
              </button>
            </li>
          )}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-neutral-500">The card that showed this has been removed.</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {manager && (
          <button
            type="button"
            disabled={busy !== null}
            aria-expanded={records !== null}
            onClick={() => (records ? setRecords(null) : void run('records', async () => setRecords(await call(`/api/alerts/${alert.id}/records`, 'GET'))))}
            className={SECONDARY}
          >
            {busy === 'records' ? 'Looking…' : records ? 'Hide the records' : 'See the records'}
          </button>
        )}
        {alert.mutes.length > 0 && (
          <button type="button" disabled={busy !== null} onClick={() => void run('mute', () => onMute(!alert.muted))} className={`${SECONDARY} max-w-full truncate`}>
            {alert.muted ? 'Unmute' : 'Mute'} “{alert.mutes[0]}”{alert.mutes.length > 1 ? ` and ${alert.mutes.length - 1} more` : ''}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}

      {records && (
        <div className="mt-4">
          <p className="text-xs text-neutral-500">{records.total === 1 ? '1 record' : `${records.total.toLocaleString('en')} records`}. Only Owners and Admins can open this list.</p>
          <ul className="mt-2 max-h-80 divide-y divide-neutral-800 overflow-y-auto border-t border-neutral-800">
            {records.rows.map((r) => (
              <li key={r.id} className="py-2">
                <p className="text-sm text-neutral-100">{r.label}</p>
                <p className="text-xs text-neutral-500">{r.detail}</p>
              </li>
            ))}
            {records.total > records.rows.length && <li className="py-2 text-xs text-neutral-500">And {(records.total - records.rows.length).toLocaleString('en')} more.</li>}
          </ul>
        </div>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-neutral-400 hover:text-neutral-200">Why Koora picked this out</summary>
        <div className="mt-2 space-y-1.5 leading-relaxed text-neutral-400">
          <p>{alert.why}</p>
          <p>Counted: {alert.source}</p>
          <p>First noticed on {dates.date(alert.raisedAt, 'long')}.</p>
        </div>
      </details>
    </article>
  );
}
