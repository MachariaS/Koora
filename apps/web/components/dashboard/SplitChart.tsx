'use client';

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { MetricResult } from '@koora/analytics';
import { formatVisualValue, type ResolvedSplit, type ResolvedVisual, type VisualSeries } from '@koora/agent/visual';
import type { ChartMark } from '@koora/agent/chart-insights';
import { MARK_ROOM, MarkNote, markDots } from '@/components/analytics/ChartMarks';
import { ExplainHint, KeyboardParts, addsToSelection, chartClick, chartMenu, noBrowserMenu, partMenu, partOpacity, type ChartSelection, type SelectPart } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';
import { CHART_TICK, shortName } from './CustomCardChart';

/** Mirrors EMPTY_SPLIT_LABEL in @koora/analytics, which client code cannot import. It is not a value to filter by. */
const EMPTY_SPLIT_LABEL = 'Not set';
const clickable = (s: VisualSeries) => !s.other && s.label !== EMPTY_SPLIT_LABEL;

interface Props extends ChartSelection {
  visual: ResolvedVisual;
  split: ResolvedSplit;
  format: MetricResult['valueFormat'];
  /** Drawn as a dashed line, except on shares of 100%. */
  target?: number;
  /** Periods whose total stands out, marked above a stack. */
  marks?: ChartMark[];
  /** The second breakdown's values the dashboard is filtered to. */
  selectedSeries?: string[];
  onSelectSeries?: SelectPart;
}

/** A series' own point shape on line charts, so its colour is never the only thing that names it. */
function Marker({ index, color, x, y, opacity = 1 }: { index: number; color: string; x: number; y: number; opacity?: number }) {
  const paths = ['M-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0', 'M-3 -3h6v6h-6z', 'M0 -4L4 3H-4z', 'M0 -4.5L4.5 0L0 4.5L-4.5 0z', 'M0 4L4 -3H-4z'];
  return <path d={paths[index % paths.length]} transform={`translate(${x} ${y})`} fill={color} fillOpacity={opacity} stroke="#171717" strokeWidth={1} />;
}

const percentOf = (value: number, total: number): string => {
  const share = total ? (value / total) * 100 : 0;
  return share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
};

interface TooltipProps extends Pick<ChartSelection, 'onMenu' | 'onExplain'> {
  active?: boolean;
  label?: string | number;
  split: ResolvedSplit;
  format: Props['format'];
  marks: ChartMark[];
}

function SplitTooltip({ active, label, split, format, marks, onMenu, onExplain }: TooltipProps) {
  const row = active ? split.rows.find((r) => r.label === String(label)) : undefined;
  if (!row) return null;
  const lines = split.series.flatMap((s, i) => (row.values[i] === null || (split.additive && row.values[i] === 0) ? [] : [{ s, value: row.values[i]! }]));
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      <p className="flex justify-between gap-4 text-neutral-400">
        <span>{filterValueLabel(row.label)}</span>
        <span className="font-semibold tabular-nums text-neutral-100">{formatVisualValue(row.total, format)}</span>
      </p>
      {/* Top of the stack first, the way the eye meets it. */}
      {[...lines].reverse().map(({ s, value }) => (
        <p key={s.label} className="mt-1 flex items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} />
          <span className="flex-1 text-neutral-300">{filterValueLabel(s.label)}</span>
          <span className="pl-3 tabular-nums text-neutral-100">
            {formatVisualValue(value, format)}
            {split.additive && <span className="text-neutral-500"> ({percentOf(value, row.total)})</span>}
          </span>
        </p>
      ))}
      <MarkNote mark={marks.find((m) => m.label === row.label)} />
      <ExplainHint onMenu={onMenu} onExplain={onExplain} />
    </div>
  );
}

/** Two breakdowns at once: the first along the axis, the second by colour (D2.2). */
export function SplitChart({ visual, split, format, target, marks = [], selected, onSelect, onMenu, onExplain, selectedSeries, onSelectSeries }: Props) {
  const { chart, isTime } = visual;
  // Enough points to tell the lines apart, without a crowd of them.
  const markerStep = Math.ceil(split.rows.length / 12);
  const full = chart === 'stacked100';
  const stacked = full || chart === 'stacked';
  const rowLabels = split.rows.map((r) => r.label);
  const rowOpacity = partOpacity(rowLabels, selected);
  const seriesOpacity = partOpacity(split.series.map((s) => s.label), selectedSeries);
  const data = split.rows.map((r) => ({
    label: r.label,
    ...Object.fromEntries(r.values.map((v, i) => [`s${i}`, full && v !== null ? (r.total ? (v / r.total) * 100 : 0) : v])),
  }));
  const slant = !isTime && data.length > 3;
  const margin = { top: 4 + (marks.length ? MARK_ROOM : 0), right: marks.length ? 8 : 4, bottom: 0, left: -8 };
  const pickSeries = (s: VisualSeries, e: unknown) => {
    if (clickable(s)) onSelectSeries?.(s.label, addsToSelection(e as MouseEvent));
  };

  const frame = [
    <CartesianGrid key="grid" strokeDasharray="3 3" stroke="#262626" vertical={false} />,
    <XAxis
      key="x"
      dataKey="label"
      tick={CHART_TICK}
      axisLine={false}
      tickLine={false}
      minTickGap={12}
      {...(isTime ? {} : { interval: 0, tickFormatter: shortName })}
      {...(slant ? { angle: -35, textAnchor: 'end' as const, height: 52 } : {})}
    />,
    <YAxis
      key="y"
      tick={CHART_TICK}
      axisLine={false}
      tickLine={false}
      width={48}
      {...(full ? { domain: [0, 100], ticks: [0, 50, 100] } : { tickCount: 4 })}
      tickFormatter={(v: unknown) => (full ? `${Number(v)}%` : formatVisualValue(Number(v), format, true))}
    />,
    ...(target === undefined || full
      ? []
      : [<ReferenceLine key="target" y={target} stroke="#d4d4d4" strokeDasharray="4 3" strokeWidth={1.5} ifOverflow="extendDomain" />]),
  ];
  // On bars a plain click already filters, by the bar or by its colour.
  const explainOnClick = stacked || chart === 'grouped' ? (onSelectSeries ? undefined : onExplain) : onExplain;
  const menu = chartMenu(onMenu);
  const explainClick = { onClick: chartClick(undefined, explainOnClick), onContextMenu: menu, style: explainOnClick ? { cursor: 'pointer' } : undefined };
  const tooltip = <SplitTooltip split={split} format={format} marks={marks} onMenu={onMenu} onExplain={explainOnClick} />;

  return (
    <div className="mt-4 flex min-h-[150px] w-full flex-1 flex-col">
      <ul aria-label="Colours" className="mb-2 flex max-h-12 shrink-0 flex-wrap gap-x-3 gap-y-0.5 overflow-y-auto text-[11px]">
        {split.series.map((s, i) => {
          const name = filterValueLabel(s.label);
          const content = (
            <>
              {chart === 'line' ? (
                <svg aria-hidden className="h-2.5 w-2.5 shrink-0" viewBox="-5 -5 10 10"><Marker index={i} color={s.color} x={0} y={0} /></svg>
              ) : (
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} />
              )}
              <span className="max-w-[9rem] truncate" title={name}>{name}</span>
            </>
          );
          const opacity = seriesOpacity(s.label) < 1 ? 0.6 : 1;
          return (
            <li key={s.label} style={{ opacity }}>
              {onSelectSeries && clickable(s) ? (
                <button
                  type="button"
                  aria-pressed={selectedSeries?.includes(s.label) ?? false}
                  title={`Filter the dashboard by ${name}`}
                  onClick={(e) => pickSeries(s, e)}
                  className="flex items-center gap-1.5 rounded text-neutral-300 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60"
                >
                  {content}
                </button>
              ) : (
                <span className="flex items-center gap-1.5 text-neutral-300">{content}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="min-h-0 flex-1" onContextMenu={noBrowserMenu(onMenu)}>
        <ResponsiveContainer width="100%" height="100%">
          {chart === 'line' ? (
            <LineChart data={data} margin={margin} {...explainClick}>
              {frame}
              <Tooltip content={tooltip} cursor={{ stroke: '#525252' }} />
              {split.series.map((s, i) => (
                <Line
                  key={s.label}
                  type="linear"
                  dataKey={`s${i}`}
                  stroke={s.color}
                  strokeWidth={2}
                  strokeOpacity={seriesOpacity(s.label)}
                  isAnimationActive={false}
                  dot={(p: unknown) => {
                    const { cx, cy, index } = p as { cx?: number; cy?: number | null; index: number };
                    const at = (n: number) => split.rows[n]?.values[i] ?? null;
                    // A period with no neighbours has no line to show it, so it always gets its point.
                    const alone = at(index - 1) === null && at(index + 1) === null;
                    if (cx === undefined || cy === undefined || cy === null || at(index) === null || (index % markerStep && !alone)) return <g key={index} />;
                    return <Marker key={index} index={i} color={s.color} x={cx} y={cy} opacity={seriesOpacity(s.label)} />;
                  }}
                  activeDot={{ r: 5 }}
                />
              ))}
            </LineChart>
          ) : chart === 'stacked_area' ? (
            <AreaChart data={data} margin={margin} {...explainClick}>
              {frame}
              <Tooltip content={tooltip} cursor={{ stroke: '#525252' }} />
              {split.series.map((s, i) => (
                <Area
                  key={s.label}
                  type="linear"
                  dataKey={`s${i}`}
                  stackId="all"
                  // The card's own colour between bands, so neighbours never touch.
                  stroke="#171717"
                  strokeWidth={2}
                  fill={s.color}
                  fillOpacity={0.85 * seriesOpacity(s.label)}
                  isAnimationActive={false}
                  activeDot={false}
                />
              ))}
              {markDots(marks)}
            </AreaChart>
          ) : (
            <BarChart data={data} margin={margin} barGap={2} onClick={chartClick(onSelect, explainOnClick)} onContextMenu={menu} style={onSelect || onSelectSeries || explainOnClick ? { cursor: 'pointer' } : undefined}>
              {frame}
              <Tooltip content={tooltip} cursor={{ fill: 'rgba(163,163,163,0.08)' }} />
              {split.series.map((s, i) => (
                <Bar
                  key={s.label}
                  dataKey={`s${i}`}
                  {...(stacked ? { stackId: 'all' } : {})}
                  fill={s.color}
                  maxBarSize={stacked ? 32 : 18}
                  isAnimationActive={false}
                  // Periods cannot be filtered by, so there a segment stands for its colour instead.
                  onClick={onSelect ? undefined : (_, __, e) => pickSeries(s, e)}
                  shape={(p: unknown) => {
                    const { x = 0, y = 0, width = 0, height = 0, payload } = p as { x?: number; y?: number; width?: number; height?: number; payload?: { label: string } };
                    if (!height || !width) return <g />;
                    // Recharts draws a negative value with a negative height.
                    const tall = Math.abs(height);
                    return (
                      <rect
                        x={x}
                        y={Math.min(y, y + height)}
                        width={width}
                        // 2px of card between segments; a sliver still shows as one pixel.
                        height={stacked ? Math.max(1, tall - 2) : tall}
                        rx={stacked ? 1 : 2}
                        fill={s.color}
                        fillOpacity={Math.min(rowOpacity(payload?.label ?? ''), seriesOpacity(s.label))}
                      />
                    );
                  }}
                />
              ))}
              {markDots(marks)}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <KeyboardParts labels={rowLabels} selected={selected} onSelect={onSelect} />
    </div>
  );
}

/** The same two breakdowns as a table, with a total for every row and column (D2.2). */
export function PivotTable({ split, format, selected, onSelect, onMenu, selectedSeries, onSelectSeries }: Props) {
  // An average of averages is not a sum, so its last column is not called a total.
  const totalName = split.additive ? 'Total' : 'Overall';
  const show = (v: number | null) => (v === null ? <span className="text-neutral-600">–</span> : formatVisualValue(v, format));
  const header = (label: string, chosen: string[] | undefined, pick: SelectPart | undefined) => {
    const name = filterValueLabel(label);
    if (!pick || label === EMPTY_SPLIT_LABEL) return <span title={name}>{name}</span>;
    return (
      <button
        type="button"
        aria-pressed={chosen?.includes(label) ?? false}
        title={`Filter the dashboard by ${name}`}
        onClick={(e) => pick(label, addsToSelection(e))}
        className="max-w-full truncate rounded text-inherit hover:text-teal-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 aria-pressed:text-teal-300"
      >
        {name}
      </button>
    );
  };
  const left = 'sticky left-0 z-10 max-w-[10rem] truncate bg-neutral-900 pr-3 text-left';
  return (
    <div className="mt-4 min-h-0 flex-1 overflow-auto">
      <table className="w-full border-separate border-spacing-0 text-xs tabular-nums">
        <thead>
          <tr className="text-neutral-400">
            <td className="sticky left-0 top-0 z-20 border-b border-neutral-700 bg-neutral-900" />
            {split.series.map((s) => (
              <th key={s.label} scope="col" className="sticky top-0 z-10 max-w-[9rem] truncate border-b border-neutral-700 bg-neutral-900 px-2 py-1.5 text-right font-medium">
                {header(s.label, selectedSeries, onSelectSeries)}
              </th>
            ))}
            <th scope="col" className="sticky top-0 z-10 border-b border-neutral-700 bg-neutral-900 py-1.5 pl-2 text-right font-semibold text-neutral-200">{totalName}</th>
          </tr>
        </thead>
        <tbody>
          {split.rows.map((r) => (
            <tr key={r.label} className="text-neutral-300" onContextMenu={partMenu(onMenu, r.label)}>
              <th scope="row" className={`${left} border-b border-neutral-800 py-1.5 font-normal`}>{header(r.label, selected, onSelect)}</th>
              {r.values.map((v, i) => (
                <td key={split.series[i]!.label} className="border-b border-neutral-800 px-2 py-1.5 text-right">{show(v)}</td>
              ))}
              <td className="border-b border-neutral-800 py-1.5 pl-2 text-right font-semibold text-neutral-100">{show(r.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold text-neutral-100">
            <th scope="row" className={`${left} bottom-0 z-20 py-1.5`}>{totalName}</th>
            {split.totals.map((t, i) => (
              <td key={split.series[i]!.label} className="sticky bottom-0 bg-neutral-900 px-2 py-1.5 text-right">{show(t)}</td>
            ))}
            <td className="sticky bottom-0 bg-neutral-900 py-1.5 pl-2 text-right">{show(split.total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
