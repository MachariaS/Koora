'use client';

import { MAX_VISUAL_LIMIT, VISUAL_COLORS, VISUAL_RAMPS, type ChartType, type VisualSpec } from '@koora/agent/visual';

interface Props {
  value: VisualSpec;
  /** What the metric is broken down by: nothing, groups such as departments, or periods. */
  breakdown: 'none' | 'group' | 'time';
  onChange: (value: VisualSpec) => void;
}

const CHARTS: Array<{ value: ChartType; label: string }> = [
  { value: 'auto', label: 'Automatic' },
  { value: 'number', label: 'Number only' },
  { value: 'bar', label: 'Bars' },
  { value: 'column', label: 'Columns' },
  { value: 'line', label: 'Line' },
];
const COLOR_LABELS = { teal: 'Teal', blue: 'Blue', amber: 'Amber' } as const;

const SELECT_CLASS =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none';

/** The card builder's chart settings (D2.1). They change how the card looks, never its numbers. */
export function CardAppearance({ value, breakdown, onChange }: Props) {
  const set = (patch: Partial<VisualSpec>) => onChange({ ...value, ...patch });
  const chart = value.chart ?? 'auto';
  const isBar = chart === 'bar' || (chart !== 'number' && breakdown === 'group' && chart !== 'column');
  const showValues = value.showValues ?? isBar;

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
            {CHARTS.map((c) => {
              const unavailable = c.value === 'line' && breakdown !== 'time';
              return (
                <button
                  key={c.value}
                  type="button"
                  aria-pressed={chart === c.value}
                  disabled={unavailable}
                  title={unavailable ? 'A line needs a breakdown by period' : undefined}
                  onClick={() => set({ chart: c.value })}
                  className={[
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40',
                    chart === c.value
                      ? 'bg-teal-600 text-white'
                      : 'border border-neutral-700 text-neutral-400 hover:text-neutral-200',
                  ].join(' ')}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          {chart !== 'number' && (
            <>
              <div className="grid grid-cols-2 gap-3">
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
                    placeholder={breakdown === 'time' ? '24' : '6'}
                    onChange={(e) => {
                      const n = Math.trunc(Number(e.target.value));
                      set({ limit: n >= 1 ? Math.min(n, MAX_VISUAL_LIMIT) : undefined });
                    }}
                    className={SELECT_CLASS}
                  />
                </label>
              </div>

              <div role="group" aria-label="Colour" className="flex items-center gap-2">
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
              </div>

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
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={showValues}
                    onChange={(e) => set({ showValues: e.target.checked })}
                    className="accent-teal-500"
                  />
                  Show values on the chart
                </label>
              </div>
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
