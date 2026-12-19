'use client';

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

export interface TrendPoint {
  month: string;
  count: number;
}

interface Props {
  data: TrendPoint[];
  loading?: boolean;
  /** Off for printed pages, which must not catch the line mid-way. */
  animate?: boolean;
}

interface TooltipPayload {
  active?: boolean;
  payload?: Array<{ value?: number }>;
  label?: string;
}

function CustomTooltip({ active, payload, label }: TooltipPayload) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{label}</p>
      <p className="mt-0.5 text-base font-semibold text-teal-300">
        {payload[0].value?.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-neutral-400">employees</span>
      </p>
    </div>
  );
}

export function HeadcountTrendChart({ data, loading = false, animate = true }: Props) {
  if (loading) {
    return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800/60" />;
  }

  if (!data.length) {
    return (
      <div className="flex h-full min-h-[160px] items-center justify-center text-sm text-neutral-500">
        No headcount history yet.
      </div>
    );
  }

  // Start the axis at zero with headroom above the peak, so a steady headcount
  // reads as a stable line in the chart rather than a line pinned to the top edge.
  const peak = Math.max(...data.map((d) => d.count), 0);
  const yMax = Math.max(4, Math.ceil(peak * 1.25));

  return (
    <div className="h-full min-h-[160px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <defs>
            <linearGradient id="headcountFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#14B8A6" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#14B8A6" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fill: '#737373', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            minTickGap={16}
          />
          <YAxis
            tick={{ fill: '#737373', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={40}
            allowDecimals={false}
            domain={[0, yMax]}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ stroke: '#2DD4BF', strokeWidth: 1, strokeDasharray: '4 4' }} />
          <Area
            type="monotone"
            dataKey="count"
            stroke="#2DD4BF"
            strokeWidth={2}
            fill="url(#headcountFill)"
            dot={false}
            isAnimationActive={animate}
            activeDot={{ r: 5, fill: '#2DD4BF', stroke: '#0a0a0a', strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
