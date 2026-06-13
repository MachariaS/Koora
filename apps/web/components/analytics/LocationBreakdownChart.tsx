'use client';

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';

export interface BreakdownPoint {
  label: string;
  count: number;
}

interface Props {
  data: BreakdownPoint[];
  loading?: boolean;
}

const TEAL_GRADIENT = ['#14B8A6', '#0D9488', '#0F766E', '#115E59', '#134E4A'];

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

export function LocationBreakdownChart({ data, loading = false }: Props) {
  if (loading) {
    return <div className="h-[320px] animate-pulse rounded-2xl bg-neutral-800" />;
  }

  if (!data.length) {
    return (
      <div className="flex h-[320px] items-center justify-center text-sm text-neutral-500">
        No location data available.
      </div>
    );
  }

  // Sort descending for visual hierarchy
  const sorted = [...data].sort((a, b) => b.count - a.count).slice(0, 10);

  return (
    <div className="h-[320px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={sorted}
          layout="vertical"
          margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            dataKey="label"
            type="category"
            tick={{ fill: '#94A3B8', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={110}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: '#1E293B' }} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]}>
            {sorted.map((_, i) => (
              <Cell
                key={i}
                fill={TEAL_GRADIENT[Math.min(i, TEAL_GRADIENT.length - 1)]}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
