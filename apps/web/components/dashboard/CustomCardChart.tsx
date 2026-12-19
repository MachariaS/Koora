'use client';

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MetricResult } from '@koora/analytics';
import { formatVisualValue, type ResolvedVisual } from '@koora/agent/visual';
import type { ChartInsights, ChartMark, ForecastPoint } from '@koora/agent/chart-insights';
import { MARK_ROOM, MarkNote, markDots } from '@/components/analytics/ChartMarks';
import { ExplainHint, KeyboardParts, chartClick, chartMenu, noBrowserMenu, partOpacity, type ChartSelection } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';

type ValueFormat = MetricResult['valueFormat'];

interface TooltipPayload extends Pick<ChartSelection, 'onMenu' | 'onExplain'> {
  active?: boolean;
  label?: string;
  format: ValueFormat;
  values: Map<string, number>;
  marks: ChartMark[];
  forecast: ForecastPoint[];
}

function PointTooltip({ active, label, format, values, marks, forecast, onMenu, onExplain }: TooltipPayload) {
  const value = values.get(String(label));
  const ahead = forecast.find((f) => f.label === label);
  if (!active || (value === undefined && !ahead)) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{filterValueLabel(String(label ?? ''))}</p>
      {value !== undefined && <p className="mt-0.5 text-base font-semibold text-neutral-100">{formatVisualValue(value, format)}</p>}
      {ahead && (
        <p className="mt-0.5 text-xs text-neutral-300">
          {value === undefined ? 'Forecast' : 'Forecast for the whole period'}: <span className="font-semibold text-neutral-100">{formatVisualValue(ahead.value, format)}</span>
          <span className="block text-neutral-400">Likely {formatVisualValue(ahead.low, format)} to {formatVisualValue(ahead.high, format)}</span>
        </p>
      )}
      <MarkNote mark={marks.find((m) => m.label === label)} />
      {value !== undefined && <ExplainHint onMenu={onMenu} onExplain={onExplain} />}
    </div>
  );
}

/** Every group is named, so long names are cut; the tooltip has them in full. */
export const shortName = (raw: string) => {
  const name = filterValueLabel(raw);
  return name.length > 12 ? `${name.slice(0, 11)}…` : name;
};

export const CHART_TICK = { fill: '#737373', fontSize: 10 };

/** A custom card's breakdown as columns, a line or an area (F3.2, D2.1). */
export function CustomCardChart({ visual, format, target, insights, selected, onSelect, onMenu, onExplain }: { visual: ResolvedVisual; format: ValueFormat; /** Drawn as a dashed line. */ target?: number; insights?: ChartInsights } & ChartSelection) {
  const { points, showValues, isTime } = visual;
  const slant = !isTime && points.length > 3;
  const color = visual.colors[0]!;
  const names = points.map((p) => p.label);
  const opacity = partOpacity(names, selected);
  const marks = insights?.marks ?? [];
  const forecast = insights?.forecast?.ok ? insights.forecast : undefined;
  const ahead = forecast?.points ?? [];
  const values = new Map(points.map((p) => [p.label, p.value]));
  // The forecast starts at the last complete period, so the two join up.
  const band = new Map<string, Partial<ForecastPoint>>(ahead.map((f) => [f.label, f]));
  const start = forecast && values.get(forecast.from);
  if (forecast && start !== undefined) band.set(forecast.from, { value: start, low: start, high: start });
  const data = [...names, ...ahead.map((f) => f.label).filter((l) => !values.has(l))].sort(ahead.length ? (a, b) => a.localeCompare(b) : () => 0).map((label) => {
    const f = band.get(label);
    return { label, value: values.get(label), ...(f ? { forecast: f.value, range: [f.low, f.high] } : {}) };
  });
  const margin = { top: (showValues ? 18 : 4) + (marks.length ? MARK_ROOM : 0), right: showValues ? 12 : marks.length ? 8 : 4, bottom: 0, left: -8 };
  // A period still to come has no records to explain.
  const real = <A extends unknown[]>(handler: ((state: { activeLabel?: string | number }, ...rest: A) => void) | undefined) =>
    handler && ((state: { activeLabel?: string | number }, ...rest: A) => values.has(String(state?.activeLabel)) && handler(state, ...rest));
  const events = {
    onClick: real(chartClick(onSelect, onExplain)),
    onContextMenu: real(chartMenu(onMenu)),
    style: onSelect || onExplain ? { cursor: 'pointer' } : undefined,
  };
  const short = (value: unknown) => formatVisualValue(Number(value), format, true);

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
    <YAxis key="y" tick={CHART_TICK} axisLine={false} tickLine={false} width={48} allowDecimals tickFormatter={short} />,
    ...(target === undefined
      ? []
      : [<ReferenceLine key="target" y={target} stroke="#d4d4d4" strokeDasharray="4 3" strokeWidth={1.5} ifOverflow="extendDomain" />]),
  ];
  const tooltip = <PointTooltip format={format} values={values} marks={marks} forecast={ahead} onMenu={onMenu} onExplain={onExplain} />;
  const over = [
    ...(ahead.length
      ? [
          <Area key="range" type="linear" dataKey="range" stroke="none" fill={color} fillOpacity={0.2} isAnimationActive={false} activeDot={false} />,
          <Line key="forecast" type="linear" dataKey="forecast" stroke={color} strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false} dot={false} activeDot={{ r: 4 }} />,
        ]
      : []),
    ...markDots(marks, showValues ? 14 : 0),
  ];
  // A bar chart draws no band; the combined one does, but without the highlight behind a column.
  const Columns = ahead.length ? ComposedChart : BarChart;
  const labels = showValues && (
    <LabelList dataKey="value" position="top" formatter={short} style={{ fill: '#a3a3a3', fontSize: 10 }} />
  );

  return (
    <div className="mt-4 min-h-[120px] w-full flex-1" onContextMenu={noBrowserMenu(onMenu)}>
      <ResponsiveContainer width="100%" height="100%">
        {visual.chart === 'line' ? (
          <ComposedChart data={data} margin={margin} {...events}>
            {frame}
            <Tooltip content={tooltip} cursor={{ stroke: '#525252' }} />
            <Line
              type="linear"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              // Drawn at once, so a PDF never catches it half way.
              isAnimationActive={false}
              dot={points.length <= 12 ? { r: 4, fill: color, strokeWidth: 0 } : false}
              activeDot={{ r: 5 }}
            >
              {labels}
            </Line>
            {over}
          </ComposedChart>
        ) : visual.chart === 'area' ? (
          <ComposedChart data={data} margin={margin} {...events}>
            {frame}
            <Tooltip content={tooltip} cursor={{ stroke: '#525252' }} />
            <Area
              type="linear"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              fill={color}
              fillOpacity={0.18}
              isAnimationActive={false}
              activeDot={{ r: 5 }}
            >
              {labels}
            </Area>
            {over}
          </ComposedChart>
        ) : (
          <Columns data={data} margin={margin} {...events}>
            {frame}
            <Tooltip content={tooltip} cursor={ahead.length ? { stroke: '#525252' } : { fill: 'rgba(163,163,163,0.08)' }} />
            <Bar dataKey="value" fill={color} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {data.map((p) => (
                <Cell key={p.label} fillOpacity={opacity(p.label)} />
              ))}
              {labels}
            </Bar>
            {over}
          </Columns>
        )}
      </ResponsiveContainer>
      <KeyboardParts labels={names} selected={selected} onSelect={onSelect} />
    </div>
  );
}
