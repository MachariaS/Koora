'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MetricSource } from '@koora/analytics';
import { useDates } from '@/components/DatePrefsProvider';

interface Props {
  /** /api/analytics/source URL for the widget, or null when closed. */
  url: string | null;
  onClose: () => void;
}

const KIND_LABELS: Record<string, string> = {
  CSV: 'CSV upload',
  GREENHOUSE: 'Greenhouse',
  LEVER: 'Lever',
  BAMBOOHR: 'BambooHR',
  GOOGLE_SHEETS: 'Google Sheets',
  AIRTABLE: 'Airtable',
  REST_API: 'REST API',
  PUSH_API: 'Push API',
  WORKDAY: 'Workday',
  CUSTOM: 'Custom',
};

const STATUS_STYLES: Record<string, string> = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-400',
  ERROR: 'bg-red-500/10 text-red-400',
  PENDING: 'bg-amber-500/10 text-amber-400',
  DISCONNECTED: 'bg-neutral-800 text-neutral-400',
};

function syncedLabel(iso: string | null, at: (iso: string) => string): string {
  if (!iso) return 'Never synced';
  const ms = Date.now() - new Date(iso).getTime();
  const hours = Math.floor(ms / 3_600_000);
  const when =
    hours < 1 ? 'less than an hour ago' : hours < 48 ? `${hours} hour${hours === 1 ? '' : 's'} ago` : `${Math.floor(hours / 24)} days ago`;
  return `Synced ${when} (${at(iso)})`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-neutral-500">{title}</h3>
      {children}
    </section>
  );
}

/** Side panel showing how a number is calculated and where its rows came from. */
export function MetricSourceDrawer({ url, onClose }: Props) {
  const dates = useDates();
  const [source, setSource] = useState<MetricSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    setSource(null);
    setError(null);
    fetch(url)
      .then(async (r) => {
        const json = (await r.json()) as MetricSource & { error?: string };
        if (!r.ok) throw new Error(json.error ?? 'Could not load the source.');
        if (!cancelled) setSource(json);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the source.');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!url) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [url, onClose]);

  if (!url) return null;

  // On document.body: inside a dashboard card, the grid's transform makes "fixed" mean fixed to the card (K8).
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Where this number comes from"
        className="fixed right-0 top-0 z-50 flex h-full w-[26rem] max-w-full flex-col bg-neutral-950 shadow-2xl ring-1 ring-neutral-800"
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-800 px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs text-neutral-500">Where this number comes from</p>
            <h2 className="truncate text-base font-semibold text-white">{source?.title ?? 'Loading…'}</h2>
          </div>
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            aria-label="Close"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
          {error && <p className="rounded-lg bg-red-500/10 p-3 text-red-300">{error}</p>}
          {!source && !error && (
            <div className="space-y-3">
              <div className="h-4 w-3/4 animate-pulse rounded bg-neutral-800" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-neutral-800" />
              <div className="h-20 animate-pulse rounded bg-neutral-800/70" />
            </div>
          )}

          {source && (
            <>
              <Section title="Formula">
                <p className="leading-relaxed text-neutral-200">{source.formula}</p>
                <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-xs">
                  {source.details.map((d) => (
                    <div key={d.label} className="contents">
                      <dt className="text-neutral-500">{d.label}</dt>
                      <dd className="text-neutral-300">{d.value}</dd>
                    </div>
                  ))}
                </dl>
              </Section>

              <Section title="Filters">
                {source.filters.length ? (
                  <ul className="space-y-1">
                    {source.filters.map((f) => (
                      <li key={f} className="rounded-md bg-neutral-900 px-2.5 py-1.5 text-neutral-300 ring-1 ring-neutral-800">
                        {f}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-neutral-500">None</p>
                )}
              </Section>

              {source.window && (
                <Section title="Period">
                  <p className="text-neutral-300">{source.window}</p>
                </Section>
              )}

              <Section title="Datasets">
                <ul className="space-y-1">
                  {source.datasets.map((d) => (
                    <li key={d.model} className="flex justify-between text-neutral-300">
                      <span>{d.label}</span>
                      <span className="tabular-nums text-neutral-500">{d.rows.toLocaleString()} rows</span>
                    </li>
                  ))}
                </ul>
              </Section>

              <Section title="Data sources">
                {source.sources.length === 0 && source.unlinkedRows === 0 && (
                  <p className="text-neutral-500">No rows yet.</p>
                )}
                <ul className="space-y-2">
                  {source.sources.map((s) => (
                    <li key={s.id} className="rounded-lg bg-neutral-900 p-3 ring-1 ring-neutral-800">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-neutral-100">{s.name}</span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[s.status] ?? STATUS_STYLES.DISCONNECTED}`}>
                          {s.status.toLowerCase()}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-neutral-500">
                        {KIND_LABELS[s.kind] ?? s.kind} · {s.rows.toLocaleString()} rows
                      </p>
                      <p className="mt-0.5 text-xs text-neutral-500">{syncedLabel(s.lastSyncedAt, (iso) => dates.dateTime(iso, 'medium'))}</p>
                    </li>
                  ))}
                  {source.unlinkedRows > 0 && (
                    <li className="rounded-lg bg-neutral-900 p-3 text-xs text-neutral-400 ring-1 ring-neutral-800">
                      {source.unlinkedRows.toLocaleString()} rows added by hand or before sources were tracked.
                    </li>
                  )}
                </ul>
              </Section>

              {source.notes.length > 0 && (
                <Section title="Notes">
                  <ul className="list-disc space-y-1 pl-4 text-xs text-neutral-400">
                    {source.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </Section>
              )}
            </>
          )}
        </div>

        {source && (
          <div className="border-t border-neutral-800 px-5 py-3 text-xs text-neutral-500">
            {source.lastSyncedAt ? `Data last synced ${dates.dateTime(source.lastSyncedAt, 'medium')}` : 'No synced sources behind this number.'}
          </div>
        )}
      </aside>
    </>,
    document.body,
  );
}
