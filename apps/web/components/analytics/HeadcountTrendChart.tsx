'use client';

import {
  LineChart,
  Line,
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
}

interface TooltipPayload {
  active?: boolean;
  payload?: Array<{ value?: number }>;
  label?: string;
}

function CustomTooltip({ active, payload, label }: TooltipPayload) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl bg-neutral-800 px-4 py-3 ring-1 ring-neutral-700">
      <p className="text-xs text-neutral-400">{label}</p>
      <p className="mt-1 text-lg font-bold text-teal-400">
        {payload[0].value?.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-neutral-400">employees</span>
      </p>
    </div>
  );
}

export function HeadcountTrendChart({ data, loading = false }: Props) {
  if (loading) {
    return (
      <div className="h-[320px] animate-pulse rounded-2xl bg-neutral-800" />
    );
  }

  return (
    <div className="h-[320px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={40}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ stroke: '#0F766E', strokeWidth: 1 }} />
          <Line
            type="monotone"
            dataKey="count"
            stroke="#14B8A6"
            strokeWidth={2.5}
            dot={{ fill: '#0D9488', r: 4, strokeWidth: 0 }}
            activeDot={{ r: 6, fill: '#14B8A6', strokeWidth: 0 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
