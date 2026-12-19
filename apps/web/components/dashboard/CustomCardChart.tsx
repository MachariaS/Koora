'use client';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MetricResult } from '@koora/analytics';
import { formatVisualValue, type ResolvedVisual } from '@koora/agent/visual';
import { ExplainHint, KeyboardParts, chartClick, chartMenu, noBrowserMenu, partOpacity, type ChartSelection } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';

type ValueFormat = MetricResult['valueFormat'];

interface TooltipPayload extends Pick<ChartSelection, 'onMenu' | 'onExplain'> {
  active?: boolean;
  payload?: Array<{ value?: number }>;
  label?: string;
  format: ValueFormat;
}

function PointTooltip({ active, payload, label, format, onMenu, onExplain }: TooltipPayload) {
  const value = payload?.[0]?.value;
  if (!active || value === undefined) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{filterValueLabel(String(label ?? ''))}</p>
      <p className="mt-0.5 text-base font-semibold text-neutral-100">{formatVisualValue(value, format)}</p>
      <ExplainHint onMenu={onMenu} onExplain={onExplain} />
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
export function CustomCardChart({ visual, format, target, selected, onSelect, onMenu, onExplain }: { visual: ResolvedVisual; format: ValueFormat; /** Drawn as a dashed line. */ target?: number } & ChartSelection) {
  const { points, showValues, isTime } = visual;
  const slant = !isTime && points.length > 3;
  const color = visual.colors[0]!;
  const names = points.map((p) => p.label);
  const opacity = partOpacity(names, selected);
  const margin = { top: showValues ? 18 : 4, right: showValues ? 12 : 4, bottom: 0, left: -8 };
  const events = {
    onClick: chartClick(onSelect, onExplain),
    onContextMenu: chartMenu(onMenu),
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
  const labels = showValues && (
    <LabelList dataKey="value" position="top" formatter={short} style={{ fill: '#a3a3a3', fontSize: 10 }} />
  );

  return (
    <div className="mt-4 min-h-[120px] w-full flex-1" onContextMenu={noBrowserMenu(onMenu)}>
      <ResponsiveContainer width="100%" height="100%">
        {visual.chart === 'line' ? (
          <LineChart data={points} margin={margin} {...events}>
            {frame}
            <Tooltip content={<PointTooltip format={format} onMenu={onMenu} onExplain={onExplain} />} cursor={{ stroke: '#525252' }} />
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
          </LineChart>
        ) : visual.chart === 'area' ? (
          <AreaChart data={points} margin={margin} {...events}>
            {frame}
            <Tooltip content={<PointTooltip format={format} onMenu={onMenu} onExplain={onExplain} />} cursor={{ stroke: '#525252' }} />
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
          </AreaChart>
        ) : (
          <BarChart
            data={points}
            margin={margin}
            {...events}
          >
            {frame}
            <Tooltip content={<PointTooltip format={format} onMenu={onMenu} onExplain={onExplain} />} cursor={{ fill: 'rgba(163,163,163,0.08)' }} />
            <Bar dataKey="value" fill={color} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false}>
              {points.map((p) => (
                <Cell key={p.label} fillOpacity={opacity(p.label)} />
              ))}
              {labels}
            </Bar>
          </BarChart>
        )}
      </ResponsiveContainer>
      <KeyboardParts labels={names} selected={selected} onSelect={onSelect} />
    </div>
  );
}
