'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** Most recent periods a card draws; older ones stay in the source. */
const MAX_PERIODS = 24;

interface TooltipPayload {
  active?: boolean;
  payload?: Array<{ value?: number }>;
  label?: string;
}

function PeriodTooltip({ active, payload, label }: TooltipPayload) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{label}</p>
      <p className="mt-0.5 text-base font-semibold text-teal-300">{payload[0]?.value?.toLocaleString()}</p>
    </div>
  );
}

/** A custom card's breakdown by period (F3.2), oldest on the left. */
export function CustomCardTimeChart({ data }: { data: Array<{ label: string; value: number }> }) {
  const points = data.slice(-MAX_PERIODS);
  return (
    <div className="mt-4 min-h-[120px] w-full flex-1">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={12} />
          <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} width={44} allowDecimals />
          <Tooltip content={<PeriodTooltip />} cursor={{ fill: 'rgba(20,184,166,0.08)' }} />
          <Bar dataKey="value" fill="#14B8A6" radius={[3, 3, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
