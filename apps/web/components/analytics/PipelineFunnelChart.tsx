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
  LabelList,
} from 'recharts';

export interface FunnelPoint {
  stage: string;
  count: number;
}

interface Props {
  data: FunnelPoint[];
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
        <span className="ml-1 text-xs font-normal text-neutral-400">candidates</span>
      </p>
    </div>
  );
}

// Drop-off percentage label relative to the top stage
function dropOffLabel(count: number, max: number): string {
  if (max === 0) return '';
  const pct = Math.round((count / max) * 100);
  return `${pct}%`;
}

export function PipelineFunnelChart({ data, loading = false }: Props) {
  if (loading) {
    return <div className="h-[320px] animate-pulse rounded-2xl bg-neutral-800" />;
  }

  const sorted = [...data].sort((a, b) => b.count - a.count);
  const max = sorted[0]?.count ?? 1;

  // Assign lightness: top stage brightest, descending
  const fills = sorted.map((_, i) => {
    const t = 1 - (i / Math.max(sorted.length - 1, 1)) * 0.6;
    const r = Math.round(20 + t * 0);
    const g = Math.round(184 * t);
    const b = Math.round(166 * t);
    return `rgb(${r},${g},${b})`;
  });

  const withPct = sorted.map((d) => ({ ...d, pct: dropOffLabel(d.count, max) }));

  return (
    <div className="h-[320px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={withPct}
          layout="vertical"
          margin={{ top: 0, right: 60, bottom: 0, left: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            dataKey="stage"
            type="category"
            tick={{ fill: '#94A3B8', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={120}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: '#1E293B' }} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]}>
            {withPct.map((_, i) => (
              <Cell key={i} fill={fills[i]} />
            ))}
            <LabelList
              dataKey="pct"
              position="right"
              style={{ fill: '#64748B', fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
