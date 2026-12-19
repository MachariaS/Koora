'use client';

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';

export interface MonthlyHAPoint {
  month: string;
  hires: number;
  departures: number;
}

interface Props {
  data: MonthlyHAPoint[];
  loading?: boolean;
  /** What the second series is called. */
  leaversLabel?: string;
  /** Off for printed pages, which must not catch the bars mid-way. */
  animate?: boolean;
}

interface PayloadEntry {
  dataKey?: string;
  name?: string;
  value?: number;
  color?: string;
}

interface TooltipPayload {
  active?: boolean;
  payload?: PayloadEntry[];
  label?: string;
}

function CustomTooltip({ active, payload, label }: TooltipPayload) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur space-y-1">
      <p className="text-xs font-medium text-neutral-400">{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="text-sm font-semibold" style={{ color: p.color }}>
          {p.name}: {p.value?.toLocaleString()}
        </p>
      ))}
    </div>
  );
}

function CustomLegend({ leaversLabel }: { leaversLabel: string }) {
  return (
    <div className="flex items-center justify-end gap-5 text-xs text-neutral-400">
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
        Hires
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm bg-red-400" />
        {leaversLabel}
      </span>
    </div>
  );
}

export function HiresVsAttritionChart({ data, loading = false, leaversLabel = 'Departures', animate = true }: Props) {
  if (loading) {
    return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800" />;
  }

  return (
    <div className="h-full min-h-[160px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} barGap={4}>
          <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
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
            width={36}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Legend content={<CustomLegend leaversLabel={leaversLabel} />} verticalAlign="top" />
          <Bar dataKey="hires" name="Hires" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={animate} />
          <Bar
            dataKey="departures"
            name={leaversLabel}
            fill="#F87171"
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={animate}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
