'use client';

import { useEffect, useState } from 'react';
import type { FilterNote, MetricResult } from '@koora/analytics';
import { FilterBadges } from '@/components/analytics/FilterBadges';
import type { FilterValues } from '@/lib/widgets/query';
import { CustomCardTimeChart } from './CustomCardTimeChart';

interface Props {
  title: string;
  data: MetricResult | null;
  loading?: boolean;
  /** Widget instance id, used to resolve this card's MetricConfig for "Explain this". */
  cardId?: string;
  /** Dashboard layout this card belongs to. */
  layoutId?: string | null;
  /** Opens the source drawer; omitted in edit mode. */
  onShowSource?: () => void;
  /** Badges known before the data arrives, e.g. "Ignores dashboard filters". */
  notes?: FilterNote[];
  /** The dashboard filters, so "Explain this" explains the number on screen. */
  filters?: FilterValues;
}

const TEAL_GRADIENT = ['#14B8A6', '#0D9488', '#0F766E', '#115E59', '#134E4A'];

function SourceButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="See how this number is calculated"
      className="shrink-0 rounded-full border border-neutral-700 px-2 py-0.5 text-[10px] font-medium text-neutral-400 transition hover:border-teal-500 hover:text-teal-400"
    >
      Source
    </button>
  );
}

export function CustomCardWidget({ title, data, loading = false, cardId, layoutId, onShowSource, notes = [], filters }: Props) {
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  // An explanation is about one number: new filters make it out of date.
  useEffect(() => {
    setExplanation(null);
    setExplainError(null);
  }, [filters]);

  async function handleExplain() {
    if (!cardId || explaining) return;
    setExplaining(true);
    setExplainError(null);
    try {
      const res = await fetch('/api/insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'explain',
          cardId,
          layoutId: layoutId ?? undefined,
          ...(filters ? { filters: { from: filters.from, to: filters.to, departments: filters.departments } } : {}),
        }),
      });
      const json = (await res.json()) as { explanation?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Failed to generate explanation.');
      setExplanation(json.explanation ?? '');
    } catch (err) {
      setExplainError(err instanceof Error ? err.message : 'Failed to generate explanation.');
    } finally {
      setExplaining(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full flex-col">
        <div className="h-4 w-24 animate-pulse rounded bg-neutral-800" />
        <div className="mt-3 h-9 w-20 animate-pulse rounded bg-neutral-800" />
      </div>
    );
  }

  if (!data || data.error) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-medium text-neutral-400">{title}</p>
          {onShowSource && <SourceButton onClick={onShowSource} />}
        </div>
        <p className="mt-3 text-sm text-neutral-500">{data?.error ?? 'No data available.'}</p>
      </div>
    );
  }

  const allNotes = [...notes, ...(data.filterNotes ?? [])];
  const breakdown = data.breakdown ?? [];
  const maxBreakdownValue = breakdown.length ? Math.max(...breakdown.map((b) => b.value)) : 0;

  const comparison = data.comparison;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-neutral-400">{title}</p>
        <div className="flex shrink-0 items-center gap-1">
          {onShowSource && <SourceButton onClick={onShowSource} />}
          {cardId && (
            <button
              onClick={() => void handleExplain()}
              disabled={explaining}
              className="shrink-0 rounded-full border border-neutral-700 px-2 py-0.5 text-[10px] font-medium text-neutral-400 transition hover:border-teal-500 hover:text-teal-400 disabled:opacity-50"
            >
              {explaining ? 'Thinking…' : 'Explain this'}
            </button>
          )}
        </div>
      </div>
      {allNotes.length > 0 && (
        <div className="mt-1.5">
          <FilterBadges notes={allNotes} />
        </div>
      )}
      <p className="mt-3 text-4xl font-bold tracking-tight text-white">{data.formattedValue}</p>

      {comparison && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs">
          <span
            className={[
              'font-medium',
              comparison.direction === 'up'
                ? 'text-emerald-400'
                : comparison.direction === 'down'
                  ? 'text-red-400'
                  : 'text-neutral-500',
            ].join(' ')}
          >
            {comparison.direction === 'up' ? '↑' : comparison.direction === 'down' ? '↓' : '→'}{' '}
            {Math.abs(comparison.changePercent)}%
          </span>
          <span className="text-neutral-500">{comparison.type === 'target' ? 'vs target' : 'vs previous period'}</span>
        </div>
      )}

      {breakdown.length > 0 && data.breakdownKind === 'time' && <CustomCardTimeChart data={breakdown} />}

      {breakdown.length > 0 && data.breakdownKind !== 'time' && (
        <div className="mt-4 flex-1 space-y-2 overflow-auto">
          {breakdown.slice(0, 6).map((b, i) => (
            <div key={b.label} className="flex items-center gap-2">
              <span className="w-20 truncate text-xs text-neutral-400">{b.label}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-800">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: maxBreakdownValue ? `${(b.value / maxBreakdownValue) * 100}%` : '0%',
                    backgroundColor: TEAL_GRADIENT[Math.min(i, TEAL_GRADIENT.length - 1)],
                  }}
                />
              </div>
              <span className="w-8 text-right text-xs text-neutral-400">{b.value}</span>
            </div>
          ))}
        </div>
      )}

      {explanation && (
        <div className="mt-3 rounded-lg bg-neutral-800/60 p-3 text-xs leading-relaxed text-neutral-300">
          {explanation}
        </div>
      )}
      {explainError && <p className="mt-2 text-xs text-red-400">{explainError}</p>}
    </div>
  );
}
