'use client';

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { addsToSelection, partOpacity, type ChartSelection } from './chartSelection';

export interface BreakdownPoint {
  label: string;
  count: number;
}

interface Props extends ChartSelection {
  data: BreakdownPoint[];
  loading?: boolean;
  /** Determines how raw labels are formatted for display. */
  breakdownBy?: 'employmentType' | 'level';
}

const PALETTE = ['#14B8A6', '#38BDF8', '#A78BFA', '#FB923C', '#F472B6', '#FACC15', '#4ADE80', '#94A3B8'];

const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  FULL_TIME: 'Full-time',
  PART_TIME: 'Part-time',
  CONTRACTOR: 'Contractor',
  INTERN: 'Intern',
};

function formatLabel(label: string, breakdownBy: 'employmentType' | 'level'): string {
  if (breakdownBy === 'employmentType') return EMPLOYMENT_TYPE_LABELS[label] ?? label;
  return label;
}

interface TooltipPayload {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number }>;
}

function CustomTooltip({ active, payload }: TooltipPayload) {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{entry.name}</p>
      <p className="mt-1 text-lg font-bold text-teal-400">
        {entry.value?.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-neutral-400">employees</span>
      </p>
    </div>
  );
}

export function WorkforceMixChart({ data, loading = false, breakdownBy = 'employmentType', selected, onSelect }: Props) {
  if (loading) {
    return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800" />;
  }

  if (!data.length) {
    return (
      <div className="flex h-full min-h-[160px] items-center justify-center text-sm text-neutral-500">
        No data available.
      </div>
    );
  }

  const total = data.reduce((sum, d) => sum + d.count, 0);
  const chartData = data.map((d) => ({ ...d, name: formatLabel(d.label, breakdownBy) }));
  const opacity = partOpacity(data.map((d) => d.label), selected);

  return (
    <div className="flex h-full min-h-[160px] w-full items-center gap-4">
      <div className="h-full w-1/2 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="count"
              nameKey="name"
              innerRadius="55%"
              outerRadius="85%"
              paddingAngle={2}
              onClick={(_, i, e) => onSelect?.(chartData[i]!.label, addsToSelection(e))}
            >
              {chartData.map((d, i) => (
                <Cell key={i} fill={PALETTE[i % PALETTE.length]} fillOpacity={opacity(d.label)} stroke="none" cursor={onSelect ? 'pointer' : undefined} />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto">
        {chartData
          .slice()
          .sort((a, b) => b.count - a.count)
          .map((d, i) => {
            const originalIndex = chartData.indexOf(d);
            const pct = total > 0 ? Math.round((d.count / total) * 100) : 0;
            return (
              <button
                key={i}
                type="button"
                disabled={!onSelect}
                aria-pressed={onSelect ? (selected?.includes(d.label) ?? false) : undefined}
                title={onSelect ? `Filter the dashboard by ${d.name}` : undefined}
                onClick={(e) => onSelect?.(d.label, addsToSelection(e))}
                style={{ opacity: opacity(d.label) }}
                className="flex w-full items-center justify-between gap-2 rounded text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 enabled:hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2 truncate text-neutral-300">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: PALETTE[originalIndex % PALETTE.length] }}
                  />
                  <span className="truncate">{d.name}</span>
                </span>
                <span className="shrink-0 text-neutral-500">
                  {d.count.toLocaleString()} <span className="text-neutral-600">({pct}%)</span>
                </span>
              </button>
            );
          })}
      </div>
    </div>
  );
}
