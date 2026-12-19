'use client';

import { CHART_TYPES, MAX_FORECAST, MAX_VISUAL_LIMIT, VISUAL_COLORS, VISUAL_RAMPS, chartUnavailable, recommendedChart, usesSplit, type ChartType, type VisualSpec } from '@koora/agent/visual';
import { canForecast, canMark } from '@koora/agent/chart-insights';

interface Props {
  value: VisualSpec;
  /** What the metric is broken down by: nothing, groups such as departments, or periods. */
  breakdown: 'none' | 'group' | 'time';
  /** What it is broken down by second, if anything. */
  splitKind?: 'none' | 'group' | 'time';
  /** The groups add up to a whole (counts and sums, not averages or rates), so they can be parts of one. */
  additive: boolean;
  onChange: (value: VisualSpec) => void;
}

export const CHART_LABELS: Record<ChartType, string> = {
  auto: 'Automatic',
  number: 'Number only',
  bar: 'Bars',
  column: 'Columns',
  line: 'Line',
  area: 'Area',
  donut: 'Donut',
  share: 'Share of 100%',
  stacked: 'Stacked',
  stacked100: 'Stacked to 100%',
  stacked_area: 'Stacked area',
  grouped: 'Side by side',
  pivot: 'Pivot table',
};
const COLOR_LABELS = { teal: 'Teal', blue: 'Blue', amber: 'Amber' } as const;

const SELECT_CLASS =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none';

/** The card builder's chart settings (D2.1). They change how the card looks, never its numbers. */
export function CardAppearance({ value, breakdown, splitKind = 'none', additive, onChange }: Props) {
  const set = (patch: Partial<VisualSpec>) => onChange({ ...value, ...patch });
  const chart = value.chart ?? 'auto';
  const shape = { rows: breakdown, columns: splitKind, additive };
  const unavailable = (c: ChartType) => chartUnavailable(c, shape);
  // What is drawn: a choice the metric no longer supports falls back to the automatic one.
  const drawn = chart === 'auto' || unavailable(chart) ? recommendedChart(shape) : chart;
  const isSplit = splitKind !== 'none' && usesSplit(drawn, shape);
  const isParts = drawn === 'donut' || drawn === 'share';
  const isBar = drawn === 'bar' || isParts;
  const showValues = value.showValues ?? isBar;
  const isTime = breakdown === 'time';

  return (
    <fieldset className="mt-5 space-y-3 rounded-lg border border-neutral-800 p-3">
      <legend className="px-1 text-xs font-semibold text-neutral-300">Appearance</legend>
      {breakdown === 'none' ? (
        <p className="text-xs text-neutral-500">
          This card shows a single number. Pick a metric with a breakdown to choose a chart.
        </p>
      ) : (
        <>
          <div role="group" aria-label="Chart type" className="flex flex-wrap gap-1.5">
            {CHART_TYPES.map((c) => {
              const reason = unavailable(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={chart === c}
                  disabled={Boolean(reason)}
                  title={reason}
                  onClick={() => set({ chart: c })}
                  className={[
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                    chart === c
                      ? 'bg-teal-600 text-white'
                      : 'border border-neutral-700 text-neutral-400 hover:text-neutral-200',
                  ].join(' ')}
                >
                  {c === 'auto' ? `Recommended: ${CHART_LABELS[recommendedChart(shape)].toLowerCase()}` : CHART_LABELS[c]}
                </button>
              );
            })}
          </div>

          {chart !== 'number' && (
            <>
              {isSplit && drawn !== 'pivot' && additive && (
                <p className="text-xs text-neutral-500">Names the five largest colours; the rest are added up as “Other”.</p>
              )}
              {splitKind !== 'none' && !isSplit && (
                <p className="text-xs text-amber-400/90">This chart shows only the first breakdown. Choose a stacked chart, side by side or a pivot table to use both.</p>
              )}
              {isParts && (
                <p className="text-xs text-neutral-500">Shows the five largest groups; the rest are added up as “Other”.</p>
              )}
              {!isParts && <div className="grid grid-cols-2 gap-3">
                {breakdown === 'group' && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-neutral-400">Order</span>
                    <select
                      value={value.sort ?? 'largest'}
                      onChange={(e) => set({ sort: e.target.value as VisualSpec['sort'] })}
                      className={SELECT_CLASS}
                    >
                      <option value="largest">Largest first</option>
                      <option value="smallest">Smallest first</option>
                      <option value="name">By name</option>
                    </select>
                  </label>
                )}
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-neutral-400">
                    {breakdown === 'time' ? 'Most recent periods to show' : 'Groups to show'}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_VISUAL_LIMIT}
                    value={value.limit ?? ''}
                    placeholder={breakdown === 'time' ? '24' : drawn === 'pivot' ? '20' : '6'}
                    onChange={(e) => {
                      const n = Math.trunc(Number(e.target.value));
                      set({ limit: n >= 1 ? Math.min(n, MAX_VISUAL_LIMIT) : undefined });
                    }}
                    className={SELECT_CLASS}
                  />
                </label>
              </div>}

              {isTime && canForecast(drawn, isSplit) && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-neutral-400">Forecast</span>
                  <select
                    value={value.forecast ?? 0}
                    onChange={(e) => set({ forecast: Number(e.target.value) || undefined })}
                    className={SELECT_CLASS}
                  >
                    <option value={0}>None</option>
                    {[...new Set([1, 3, 6, MAX_FORECAST, ...(value.forecast ? [value.forecast] : [])])].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>{n === 1 ? 'Next period' : `Next ${n} periods`}</option>
                    ))}
                  </select>
                </label>
              )}

              {!isParts && !isSplit && <div role="group" aria-label="Colour" className="flex items-center gap-2">
                <span className="text-xs font-medium text-neutral-400">Colour</span>
                {VISUAL_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={COLOR_LABELS[c]}
                    aria-pressed={(value.color ?? 'teal') === c}
                    title={COLOR_LABELS[c]}
                    onClick={() => set({ color: c })}
                    style={{ backgroundColor: VISUAL_RAMPS[c][0] }}
                    className={[
                      'h-6 w-6 rounded-full ring-offset-2 ring-offset-neutral-900 transition',
                      (value.color ?? 'teal') === c ? 'ring-2 ring-white' : 'hover:ring-2 hover:ring-neutral-600',
                    ].join(' ')}
                  />
                ))}
              </div>}

              <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-neutral-300">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={value.showTotal !== false}
                    onChange={(e) => set({ showTotal: e.target.checked })}
                    className="accent-teal-500"
                  />
                  Show the total above the chart
                </label>
                {!isSplit && <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showValues}
                    onChange={(e) => set({ showValues: e.target.checked })}
                    className="accent-teal-500"
                  />
                  Show values on the chart
                </label>}
                {isTime && canMark(drawn, isSplit) && (
                  <label className="flex items-center gap-2" title="Unusual periods, trend breaks and new highs or lows, each with its reason on hover">
                    <input
                      type="checkbox"
                      checked={value.insights !== false}
                      onChange={(e) => set({ insights: e.target.checked ? undefined : false })}
                      className="accent-teal-500"
                    />
                    Mark what stands out
                  </label>
                )}
              </div>
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
