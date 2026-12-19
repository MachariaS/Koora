'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PointExplanation, PointField } from '@koora/agent';
import { formatVisualValue } from '@koora/agent/visual';
import { filterValueLabel, type FilterValues } from '@/lib/widgets/query';

/** Mirrors EMPTY_SPLIT_LABEL in @koora/analytics, which client code cannot import. It is not a value to filter by. */
const EMPTY_SPLIT_LABEL = 'Not set';

interface ExplainRequest {
  cardId: string;
  layoutId?: string | null;
  /** The dashboard filters, so the answer is about the numbers on screen. */
  filters?: FilterValues;
  /** One bar or point. Without it, the whole card. */
  point?: string;
}

export function requestExplanation({ cardId, layoutId, filters, point }: ExplainRequest, signal?: AbortSignal): Promise<Response> {
  return fetch('/api/insights', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      type: 'explain',
      cardId,
      layoutId: layoutId ?? undefined,
      ...(point ? { point } : {}),
      ...(filters ? { filters: { from: filters.from, to: filters.to, departments: filters.departments, ...(filters.filters ? { filters: filters.filters } : {}) } } : {}),
    }),
  });
}

interface MenuProps {
  label: string;
  x: number;
  y: number;
  onExplain: () => void;
  /** Left out when the point is not something to filter by. */
  onFilter?: () => void;
  /** The dashboard is already filtered to it. */
  filtered: boolean;
  onClose: () => void;
}

const MENU_WIDTH = 224;

/** What can be done with one bar or point, opened by a right-click or a long press. */
export function PointMenu({ label, x, y, onExplain, onFilter, filtered, onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const name = filterValueLabel(label);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector('button')?.focus();
    const close = () => onCloseRef.current();
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      before?.focus?.();
    };
  }, []);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...(ref.current?.querySelectorAll('button') ?? [])];
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(items.indexOf(document.activeElement as HTMLButtonElement) + step + items.length) % items.length]?.focus();
    }
  }

  const item = (text: string, action: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onClose();
        action();
      }}
      className="block w-full truncate rounded-lg px-3 py-2 text-left text-sm text-neutral-200 hover:bg-neutral-800 focus:bg-neutral-800 focus:outline-none"
    >
      {text}
    </button>
  );

  // Outside the card, which clips what it holds.
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={name}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 rounded-xl border border-neutral-700 bg-neutral-900 p-1 shadow-xl"
      style={{ width: MENU_WIDTH, left: Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8)), top: Math.max(8, Math.min(y, window.innerHeight - 96)) }}
    >
      {item(`Explain ${name}`, onExplain)}
      {onFilter && item(filtered ? `Stop filtering by ${name}` : `Filter by ${name}`, onFilter)}
    </div>,
    document.body,
  );
}

type Format = PointExplanation['valueFormat'];

function signed(value: number, format: Format): string {
  const size = format === 'percent' ? `${Math.abs(value)} pts` : formatVisualValue(Math.abs(value), format);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${size}`;
}

function FieldTable({ field, point, largest, onFilterBy }: { field: PointField; point: PointExplanation; largest: number; onFilterBy?: (key: string, value: string) => void }) {
  const show = (v: number | null) => (v === null ? '–' : formatVisualValue(v, point.valueFormat));
  return (
    <section>
      <h3 className="text-xs font-medium text-neutral-400">By {field.label}</h3>
      <table className="mt-1.5 w-full table-fixed text-xs tabular-nums">
        <thead className="sr-only">
          <tr>
            <th scope="col">{field.label}</th>
            <th scope="col">Before and now</th>
            <th scope="col">Change</th>
          </tr>
        </thead>
        <tbody>
          {field.parts.map((p) => {
            const name = filterValueLabel(p.label);
            return (
              <tr key={p.label} className="border-t border-neutral-800">
                <th scope="row" className="truncate py-1.5 pr-2 text-left font-normal text-neutral-200" title={name}>
                  {onFilterBy && field.filterKey && p.label !== EMPTY_SPLIT_LABEL ? (
                    <button
                      type="button"
                      title={`Filter the dashboard by ${name}`}
                      onClick={() => onFilterBy(field.filterKey!, p.label)}
                      className="max-w-full truncate rounded underline decoration-neutral-600 underline-offset-2 hover:text-teal-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
                    >
                      {name}
                    </button>
                  ) : (
                    name
                  )}
                </th>
                <td className="w-32 py-1.5 text-right text-neutral-400">
                  {show(p.previous)} → {show(p.current)}
                </td>
                <td className="w-28 py-1.5 pl-3">
                  <span className="flex items-center justify-end gap-2">
                    <span aria-hidden className="flex h-1.5 w-10 justify-end">
                      <span className="h-full rounded-full bg-teal-600" style={{ width: `${Math.max(6, (Math.abs(p.effect) / largest) * 100)}%` }} />
                    </span>
                    <span className="font-medium text-neutral-100">{signed(p.effect, point.valueFormat)}</span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {field.more > 0 && <p className="mt-1 text-[11px] text-neutral-500">{field.more} more with smaller changes</p>}
    </section>
  );
}

const BASIS: Record<PointExplanation['basis'], string> = {
  parts: 'Each list splits the same change a different way. Its changes add up to the total.',
  weighted: 'Each list splits the same change a different way. The last column is how far a group moved the result, allowing for how many records it has.',
  own: 'The last column is each group’s own change. These do not add up to the total.',
};

interface Props {
  title: string;
  /** The bar or point to explain; '' for the whole card. */
  point: string;
  labels: string[];
  onPoint: (label: string) => void;
  cardId: string;
  layoutId?: string | null;
  filters?: FilterValues;
  onFilterBy?: (key: string, value: string) => void;
  onShowSource?: () => void;
  onClose: () => void;
}

interface Answer {
  explanation?: string;
  point?: PointExplanation;
  error?: string;
}

/** Side panel that says what changed at one bar or point, and which groups changed it (D3.2). */
export function ExplainDrawer({ title, point, labels, onPoint, cardId, layoutId, filters, onFilterBy, onShowSource, onClose }: Props) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const controller = new AbortController();
    setAnswer(null);
    void (async () => {
      try {
        const res = await requestExplanation({ cardId, layoutId, filters, point }, controller.signal);
        const json = (await res.json()) as Answer;
        if (!controller.signal.aborted) setAnswer(res.ok ? json : { error: json.error ?? 'Could not explain this.' });
      } catch {
        if (!controller.signal.aborted) setAnswer({ error: 'Could not explain this. Try again in a moment.' });
      }
    })();
    return () => controller.abort();
  }, [cardId, layoutId, filters, point]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);

  const result = answer?.point;
  const largest = Math.max(0, ...(result?.fields.flatMap((f) => f.parts.map((p) => Math.abs(p.effect))) ?? []));

  return createPortal(
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Explain ${title}`}
        className="fixed right-0 top-0 z-50 flex h-full w-[28rem] max-w-full flex-col bg-neutral-950 text-neutral-200 shadow-2xl ring-1 ring-neutral-800"
      >
        <div className="flex items-start justify-between gap-3 border-b border-neutral-800 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-neutral-500">Explain</p>
            <h2 className="truncate text-base font-semibold text-white">{title}</h2>
            <select
              value={point}
              onChange={(e) => onPoint(e.target.value)}
              aria-label="What to explain"
              className="mt-2 w-full rounded-lg border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-sm text-neutral-200 [color-scheme:dark] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
            >
              <option value="">The whole card</option>
              {labels.map((l) => (
                <option key={l} value={l}>{filterValueLabel(l)}</option>
              ))}
            </select>
          </div>
          <button
            ref={closeRef}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
            aria-label="Close"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M2 2l8 8M10 2L2 10" />
            </svg>
          </button>
        </div>

        <div aria-live="polite" aria-busy={!answer} className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm">
          {!answer && (
            <div className="space-y-3">
              <p className="text-xs text-neutral-500">{point ? 'Comparing with the period before…' : 'Thinking…'}</p>
              <div className="h-8 w-1/3 animate-pulse rounded bg-neutral-800" />
              <div className="h-20 animate-pulse rounded bg-neutral-800/70" />
            </div>
          )}
          {answer?.error && <p className="rounded-lg bg-neutral-900 p-3 text-neutral-300 ring-1 ring-neutral-800">{answer.error}</p>}

          {result && (
            <div>
              <p className="flex items-baseline gap-3">
                <span className="text-3xl font-bold tracking-tight text-white">{formatVisualValue(result.current, result.valueFormat)}</span>
                <span className="text-sm font-medium text-neutral-200">
                  {result.change === 0 ? 'No change' : signed(result.change, result.valueFormat)}
                  {result.changePercent !== null && result.change !== 0 && result.valueFormat !== 'percent' && ` (${signed(result.changePercent, 'number')}%)`}
                </span>
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                {filterValueLabel(result.currentPeriod)}, against {formatVisualValue(result.previous, result.valueFormat)} {result.previousPeriod.includes(' to ') ? 'from' : 'in'} {result.previousPeriod}
              </p>
            </div>
          )}

          {answer?.explanation && <p className="whitespace-pre-line rounded-lg bg-neutral-900 p-3 leading-relaxed ring-1 ring-neutral-800">{answer.explanation}</p>}
          {result && !answer?.explanation && <p className="text-xs text-neutral-500">The AI could not write a summary just now. The numbers below are complete.</p>}

          {result && result.notes.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-xs text-neutral-400">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}

          {result && result.fields.length > 0 && (
            <>
              <p className="text-xs text-neutral-500">{BASIS[result.basis]}</p>
              {result.fields.map((f) => (
                <FieldTable
                  key={f.field}
                  field={f}
                  point={result}
                  largest={largest}
                  onFilterBy={
                    onFilterBy &&
                    ((key, value) => {
                      onClose();
                      onFilterBy(key, value);
                    })
                  }
                />
              ))}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-neutral-800 px-5 py-3 text-xs text-neutral-500">
          <span>{result ? 'Koora works out the numbers. AI writes the summary.' : answer?.explanation ? 'Written by AI from this card’s numbers.' : ''}</span>
          {onShowSource && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onShowSource();
              }}
              className="shrink-0 rounded text-teal-400 hover:text-teal-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
            >
              See the source
            </button>
          )}
        </div>
      </aside>
    </>,
    document.body,
  );
}
