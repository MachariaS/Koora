'use client';

import Link from 'next/link';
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
import { KeyboardParts, chartClick, partOpacity, type ChartSelection } from './chartSelection';

export interface FunnelPoint {
  stage: string;
  count: number;
}

interface Props extends ChartSelection {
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
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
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

export function PipelineFunnelChart({ data, loading = false, selected, onSelect }: Props) {
  if (loading) {
    return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800" />;
  }

  // No applications yet: say where they come from rather than draw an empty chart (K7).
  if (data.length === 0) {
    return (
      <div className="flex h-full min-h-[160px] flex-col items-center justify-center gap-1 text-center text-sm text-neutral-500">
        <p>No applications yet.</p>
        <p className="text-xs">
          Import applications or connect Greenhouse on{' '}
          <Link href="/data-sources" className="text-teal-400 underline-offset-2 hover:underline">
            Data Sources
          </Link>
          .
        </p>
      </div>
    );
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
  const labels = sorted.map((d) => d.stage);
  const opacity = partOpacity(labels, selected);

  return (
    <div className="h-full min-h-[160px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={withPct}
          layout="vertical"
          onClick={chartClick(onSelect)}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          margin={{ top: 0, right: 60, bottom: 0, left: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#262626" horizontal={false} />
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
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]}>
            {withPct.map((d, i) => (
              <Cell key={d.stage} fill={fills[i]} fillOpacity={opacity(d.stage)} />
            ))}
            <LabelList
              dataKey="pct"
              position="right"
              style={{ fill: '#64748B', fontSize: 11 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <KeyboardParts labels={labels} selected={selected} onSelect={onSelect} />
    </div>
  );
}
