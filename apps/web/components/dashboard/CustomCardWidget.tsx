'use client';

import { useEffect, useState } from 'react';
import type { FilterNote, MetricResult } from '@koora/analytics';
import { FilterBadges } from '@/components/analytics/FilterBadges';
import type { FilterValues } from '@/lib/widgets/query';
import { chartsFor, formatVisualValue, resolveVisual, type ChartType, type VisualSpec } from '@koora/agent/visual';
import { addsToSelection, partOpacity, type ChartSelection, type SelectPart } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';
import { CHART_LABELS } from './CardAppearance';
import { CustomCardChart } from './CustomCardChart';
import { PartsChart } from './PartsChart';
import { PivotTable, SplitChart } from './SplitChart';

interface Props extends ChartSelection {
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
  /** The card's chart settings; the defaults apply when left out. */
  visual?: VisualSpec;
  /** The same as selected and onSelect, for the second breakdown. */
  selectedSeries?: string[];
  onSelectSeries?: SelectPart;
  /** Switches the chart from the card itself. Left out in edit mode and static copies. */
  onChartChange?: (chart: ChartType) => void;
}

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

export function CustomCardWidget({ title, data, loading = false, cardId, layoutId, onShowSource, notes = [], filters, visual: visualSpec, selected, onSelect, selectedSeries, onSelectSeries, onChartChange }: Props) {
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
          ...(filters ? { filters: { from: filters.from, to: filters.to, departments: filters.departments, ...(filters.filters ? { filters: filters.filters } : {}) } } : {}),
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
  const visual = resolveVisual(visualSpec, data);
  const { points, colors } = visual;
  const maxValue = Math.max(0, ...points.map((p) => p.value));
  const valueLabels = points.map((p) => formatVisualValue(p.value, data.valueFormat, true));
  // One width for every value, so all the bars are drawn to the same scale.
  const valueWidth = `${Math.max(4, ...valueLabels.map((l) => l.length + 1))}ch`;

  const opacity = partOpacity(points.map((p) => p.label), selected);
  const charts = chartsFor(data);

  const comparison = data.comparison;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-neutral-400">{title}</p>
        <div className="flex shrink-0 items-center gap-1">
          {onChartChange && charts.length > 1 && (
            <select
              value={visual.chart}
              onChange={(e) => onChartChange(e.target.value as ChartType)}
              aria-label={`Chart type for ${title}`}
              title="Change the chart"
              className="cursor-pointer rounded-full border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-[10px] font-medium text-neutral-400 transition [color-scheme:dark] hover:border-teal-500 hover:text-teal-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
            >
              {charts.map((c) => (
                <option key={c} value={c}>{CHART_LABELS[c]}</option>
              ))}
            </select>
          )}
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
      {visual.showTotal && (
        <p className="mt-3 text-4xl font-bold tracking-tight text-white">{data.formattedValue}</p>
      )}

      {visual.showTotal && comparison && (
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

      {visual.split &&
        (visual.chart === 'pivot' ? (
          <PivotTable visual={visual} split={visual.split} format={data.valueFormat} selected={selected} onSelect={onSelect} selectedSeries={selectedSeries} onSelectSeries={onSelectSeries} />
        ) : (
          <SplitChart visual={visual} split={visual.split} format={data.valueFormat} selected={selected} onSelect={onSelect} selectedSeries={selectedSeries} onSelectSeries={onSelectSeries} />
        ))}
      {!visual.split && (visual.chart === 'column' || visual.chart === 'line' || visual.chart === 'area') && (
        <CustomCardChart visual={visual} format={data.valueFormat} selected={selected} onSelect={onSelect} />
      )}
      {(visual.chart === 'donut' || visual.chart === 'share') && (
        <PartsChart visual={visual} format={data.valueFormat} selected={selected} onSelect={onSelect} />
      )}

      {visual.chart === 'bar' && (
        <div className="mt-4 flex-1 space-y-2 overflow-auto">
          {points.map((b, i) => (
            <button
              key={b.label}
              type="button"
              disabled={!onSelect}
              aria-pressed={onSelect ? (selected?.includes(b.label) ?? false) : undefined}
              onClick={(e) => onSelect?.(b.label, addsToSelection(e))}
              // Names stay readable when another bar is chosen; only the bar itself fades right down.
              style={{ opacity: opacity(b.label) < 1 ? 0.6 : 1 }}
              className="flex w-full items-center gap-2 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 enabled:hover:bg-white/[0.04]"
            >
              <span className="w-20 shrink-0 truncate text-xs text-neutral-400" title={filterValueLabel(b.label)}>{filterValueLabel(b.label)}</span>
              <div
                className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-800"
                title={formatVisualValue(b.value, data.valueFormat)}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: maxValue ? `${(Math.max(0, b.value) / maxValue) * 100}%` : '0%',
                    backgroundColor: colors[Math.min(i, colors.length - 1)],
                    opacity: opacity(b.label) < 1 ? 0.5 : 1,
                  }}
                />
              </div>
              {visual.showValues && (
                <span className="shrink-0 text-right text-xs tabular-nums text-neutral-400" style={{ width: valueWidth }}>
                  {valueLabels[i]}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {visual.leftOut && <p className="mt-2 shrink-0 text-[11px] text-neutral-500">{visual.leftOut}</p>}

      {explanation && (
        <div className="mt-3 rounded-lg bg-neutral-800/60 p-3 text-xs leading-relaxed text-neutral-300">
          {explanation}
        </div>
      )}
      {explainError && <p className="mt-2 text-xs text-red-400">{explainError}</p>}
    </div>
  );
}
