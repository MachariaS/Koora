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
import { KeyboardParts, chartClick, partOpacity, type ChartSelection } from './chartSelection';
import { MAX_CHART_GROUPS } from '@/lib/widgets/parts';

export interface DeptPoint {
  department: string;
  count: number;
}

interface Props extends ChartSelection {
  data: DeptPoint[];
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
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{label}</p>
      <p className="mt-1 text-lg font-bold text-teal-400">
        {payload[0].value?.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-neutral-400">employees</span>
      </p>
    </div>
  );
}

const MAX_LABEL_CHARS = 24;

/** Room for the longest name at 12 px (about 7 px a character), so "Customer Success" is not cut off (K15). */
export function labelAxisWidth(labels: string[]): number {
  const longest = Math.min(MAX_LABEL_CHARS, labels.reduce((n, l) => Math.max(n, l.length), 0));
  return Math.max(60, Math.ceil(longest * 7) + 12);
}

function shortLabel(label: string): string {
  return label.length > MAX_LABEL_CHARS ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…` : label;
}

export function DepartmentBreakdownChart({ data, loading = false, selected, onSelect }: Props) {
  if (loading) {
    return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800" />;
  }

  // Sort descending for visual hierarchy
  const sorted = [...data].sort((a, b) => b.count - a.count).slice(0, MAX_CHART_GROUPS);
  const labels = sorted.map((d) => d.department);
  const opacity = partOpacity(labels, selected);

  return (
    <div className="h-full min-h-[160px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={sorted}
          layout="vertical"
          onClick={chartClick(onSelect)}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          margin={{ top: 0, right: 16, bottom: 0, left: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#262626" horizontal={false} />
          <XAxis
            type="number"
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            dataKey="department"
            type="category"
            tick={{ fill: '#94A3B8', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={labelAxisWidth(labels)}
            tickFormatter={shortLabel}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]}>
            {sorted.map((d, i) => (
              <Cell
                key={d.department}
                fillOpacity={opacity(d.department)}
                fill={TEAL_GRADIENT[Math.min(i, TEAL_GRADIENT.length - 1)]}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <KeyboardParts labels={labels} selected={selected} onSelect={onSelect} />
    </div>
  );
}
