'use client';

import { useEffect, useState } from 'react';
import type { FilterNote, MetricResult } from '@koora/analytics';
import { FilterBadges } from '@/components/analytics/FilterBadges';
import type { FilterValues } from '@/lib/widgets/query';
import { chartsFor, formatVisualValue, isSpread, resolveVisual, type ChartType, type VisualSpec } from '@koora/agent/visual';
import { insightsFor } from '@koora/agent/chart-insights';
import { MarkList, MarkSign } from '@/components/analytics/ChartMarks';
import { targetStatus, type Target } from '@koora/agent/target';
import { TargetBadge } from '@/components/analytics/TargetBadge';
import { addsToSelection, partMenu, partOpacity, type ChartSelection, type SelectPart } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';
import { CHART_LABELS } from './CardAppearance';
import { CustomCardChart } from './CustomCardChart';
import { ExplainDrawer, PointMenu, requestExplanation } from './ExplainDrawer';
import { FunnelChart, GaugeChart, HeatmapChart, TreemapChart } from './MoreCharts';
import { PartsChart } from './PartsChart';
import { PivotTable, SplitChart } from './SplitChart';
import { SpreadChart } from './SpreadCharts';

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
  /** The number to reach; with a breakdown, the number for each group. */
  target?: Target;
  /** The same as selected and onSelect, for the second breakdown. */
  selectedSeries?: string[];
  onSelectSeries?: SelectPart;
  /** Switches the chart from the card itself. Left out in edit mode and static copies. */
  onChartChange?: (chart: ChartType) => void;
  /** Points can be right-clicked to explain them: the live dashboard, not while editing. */
  pointMenu?: boolean;
  /** The data cannot be asked for again, as on a share link. */
  fixedData?: boolean;
  /** Filters the dashboard to one group an explanation names. */
  onFilterBy?: (key: string, value: string) => void;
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

export function CustomCardWidget({ title, data, loading = false, cardId, layoutId, onShowSource, notes = [], filters, visual: visualSpec, target, selected, onSelect, selectedSeries, onSelectSeries, onChartChange, pointMenu = false, fixedData = false, onFilterBy }: Props) {
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ label: string; x: number; y: number } | null>(null);
  /** The point the side panel explains; '' is the whole card, null is closed. */
  const [point, setPoint] = useState<string | null>(null);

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
      const res = await requestExplanation({ cardId, layoutId, filters });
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

  if (!data || data.error || data.tooFew) {
    const hidden = data?.tooFew && data.filterNotes?.map((n) => n.detail).join(' ');
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-medium text-neutral-400">{title}</p>
          {onShowSource && <SourceButton onClick={onShowSource} />}
        </div>
        <p className="mt-3 text-sm text-neutral-500">{data?.error ?? (hidden || 'No data available.')}</p>
      </div>
    );
  }

  const allNotes = [...notes, ...(data.filterNotes ?? [])];
  const card = { target: Boolean(target), fixed: fixedData };
  const visual = resolveVisual(visualSpec, data, card);
  const { points, colors } = visual;
  const insights = insightsFor(visualSpec, visual, data);
  const markOf = new Map(insights.marks.map((m) => [m.label, m]));
  const maxValue = Math.max(0, target?.value ?? 0, ...points.map((p) => p.value));
  // Side by side, every column or line is a mark of its own, so each is judged.
  const marks =
    visual.split && (visual.chart === 'grouped' || visual.chart === 'line')
      ? visual.split.rows.flatMap((r) => r.values.filter((v): v is number => v !== null))
      : undefined;
  const hasTargetLine = points.length > 0 && !['stacked100', 'pivot', 'heatmap', 'donut', 'share', 'treemap', 'funnel'].includes(visual.chart);
  const valueLabels = points.map((p) => formatVisualValue(p.value, data.valueFormat, true));
  // One width for every value, so all the bars are drawn to the same scale.
  const valueWidth = `${Math.max(4, ...valueLabels.map((l) => l.length + 1))}ch`;

  const opacity = partOpacity(points.map((p) => p.label), selected);
  const charts = chartsFor(data, card);

  const comparison = data.comparison;
  const labels = data.breakdown?.map((b) => b.label) ?? [];
  const onMenu = cardId && pointMenu ? (label: string, x: number, y: number) => setMenu({ label, x, y }) : undefined;
  // Periods cannot be filtered by, so there a plain click explains.
  const pointActions = { onMenu, onExplain: onMenu && !onSelect ? setPoint : undefined };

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
              onClick={() => (labels.length ? setPoint('') : void handleExplain())}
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
      {visual.showTotal && !(data.value === null && points.length > 0) && (
        <p className="mt-3 text-4xl font-bold tracking-tight text-white">{data.formattedValue}</p>
      )}
      {data.noData && <p className="mt-1.5 text-xs text-neutral-500">No data in this period</p>}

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

      {target && visual.chart !== 'gauge' && (
        <div className="mt-1.5">
          <TargetBadge status={targetStatus(data, target, marks)} targetLabel={formatVisualValue(target.value, data.valueFormat)} line={hasTargetLine} />
        </div>
      )}

      {visual.chart === 'gauge' && target && data.value !== null && !data.noData && (
        <GaugeChart value={data.value} target={target} format={data.valueFormat} color={colors[0]!} />
      )}
      {visual.split && visual.chart === 'heatmap' && (
        <HeatmapChart split={visual.split} format={data.valueFormat} color={colors[1] ?? colors[0]!} showValues={visual.showValues} selected={selected} onSelect={onSelect} onMenu={onMenu} selectedSeries={selectedSeries} onSelectSeries={onSelectSeries} />
      )}
      {isSpread(visual.chart) && data.spread && (
        <SpreadChart spread={data.spread} title={title} format={data.valueFormat} color={colors[1] ?? colors[0]!} showValues={visual.showValues} />
      )}
      {visual.chart === 'funnel' && <FunnelChart {...pointActions} visual={visual} format={data.valueFormat} selected={selected} onSelect={onSelect} />}
      {visual.chart === 'treemap' && <TreemapChart {...pointActions} visual={visual} format={data.valueFormat} selected={selected} onSelect={onSelect} />}
      {visual.split && visual.chart !== 'heatmap' &&
        (visual.chart === 'pivot' ? (
          <PivotTable {...pointActions} visual={visual} split={visual.split} format={data.valueFormat} selected={selected} onSelect={onSelect} selectedSeries={selectedSeries} onSelectSeries={onSelectSeries} />
        ) : (
          <SplitChart {...pointActions} marks={insights.marks} visual={visual} split={visual.split} format={data.valueFormat} target={target?.value} selected={selected} onSelect={onSelect} selectedSeries={selectedSeries} onSelectSeries={onSelectSeries} />
        ))}
      {!visual.split && (visual.chart === 'column' || visual.chart === 'line' || visual.chart === 'area') && (
        <CustomCardChart {...pointActions} insights={insights} visual={visual} format={data.valueFormat} target={target?.value} selected={selected} onSelect={onSelect} />
      )}
      {(visual.chart === 'donut' || visual.chart === 'share') && (
        <PartsChart {...pointActions} visual={visual} format={data.valueFormat} selected={selected} onSelect={onSelect} />
      )}

      {visual.chart === 'bar' && (
        <div className="mt-4 flex-1 space-y-2 overflow-auto">
          {points.map((b, i) => (
            <button
              key={b.label}
              type="button"
              disabled={!onSelect && !onMenu}
              aria-pressed={onSelect ? (selected?.includes(b.label) ?? false) : undefined}
              onClick={(e) => (onSelect ? onSelect(b.label, addsToSelection(e)) : setPoint(b.label))}
              onContextMenu={partMenu(onMenu, b.label)}
              // Names stay readable when another bar is chosen; only the bar itself fades right down.
              style={{ opacity: opacity(b.label) < 1 ? 0.6 : 1 }}
              className="flex w-full items-center gap-2 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 enabled:hover:bg-white/[0.04]"
            >
              <span className="w-20 shrink-0 truncate text-xs text-neutral-400" title={filterValueLabel(b.label)}>{filterValueLabel(b.label)}</span>
              <div className="relative flex-1" title={`${formatVisualValue(b.value, data.valueFormat)}${onMenu ? ` (${onSelect ? 'right-click' : 'click'} to explain)` : ''}${markOf.has(b.label) ? `\n${markOf.get(b.label)!.note}` : ''}`}>
                <div className="h-2 overflow-hidden rounded-full bg-neutral-800">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: maxValue ? `${(Math.max(0, b.value) / maxValue) * 100}%` : '0%',
                      backgroundColor: colors[Math.min(i, colors.length - 1)],
                      opacity: opacity(b.label) < 1 ? 0.5 : 1,
                    }}
                  />
                </div>
                {target && target.value >= 0 && maxValue > 0 && (
                  // Taller than its row, so the marks of all the bars read as one dashed line.
                  <span
                    aria-hidden
                    className="absolute -inset-y-1 -ml-px border-l-[1.5px] border-dashed border-neutral-300"
                    style={{ left: `${(target.value / maxValue) * 100}%` }}
                  />
                )}
              </div>
              {markOf.size > 0 && (
                // Kept in every row, so all the bars stay on one scale.
                <span className="w-3.5 shrink-0" title={markOf.get(b.label)?.note}>
                  {markOf.has(b.label) && <MarkSign kind={markOf.get(b.label)!.kind} />}
                </span>
              )}
              {visual.showValues && (
                <span className="shrink-0 text-right text-xs tabular-nums text-neutral-400" style={{ width: valueWidth }}>
                  {valueLabels[i]}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {insights.forecast && (
        <p className="mt-2 shrink-0 text-[11px] text-neutral-500">{insights.forecast.ok ? insights.forecast.note : insights.forecast.reason}</p>
      )}
      <MarkList marks={insights.marks} />
      {visual.leftOut && <p className="mt-2 shrink-0 text-[11px] text-neutral-500">{visual.leftOut}</p>}

      {explanation && (
        <div className="mt-3 rounded-lg bg-neutral-800/60 p-3 text-xs leading-relaxed text-neutral-300">
          {explanation}
        </div>
      )}
      {explainError && <p className="mt-2 text-xs text-red-400">{explainError}</p>}
      {menu && (
        <PointMenu
          {...menu}
          onExplain={() => setPoint(menu.label)}
          onFilter={onSelect ? () => onSelect(menu.label, false) : undefined}
          filtered={selected?.length === 1 && selected[0] === menu.label}
          onClose={() => setMenu(null)}
        />
      )}
      {point !== null && cardId && (
        <ExplainDrawer
          title={title}
          point={point}
          labels={labels}
          onPoint={setPoint}
          cardId={cardId}
          layoutId={layoutId}
          filters={filters}
          onFilterBy={onFilterBy}
          onShowSource={onShowSource}
          onClose={() => setPoint(null)}
        />
      )}
    </div>
  );
}
