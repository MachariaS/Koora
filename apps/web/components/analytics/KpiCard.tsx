'use client';

import type { ReactNode } from 'react';

interface Props {
  title: string;
  value: number | string;
  unit?: string;
  trend?: number;
  trendLabel?: string;
  /** Short line under the value explaining what it measures. */
  caption?: string;
  icon?: ReactNode;
  /** Shown beside the caption, e.g. when the card does not follow a filter. */
  badge?: ReactNode;
  /** A line of its own under the caption, e.g. whether the target is met. */
  status?: ReactNode;
  loading?: boolean;
}

function TrendBadge({ trend, label }: { trend: number; label?: string }) {
  const isPositive = trend >= 0;
  const colour = isPositive
    ? 'bg-emerald-500/10 text-emerald-400'
    : 'bg-red-500/10 text-red-400';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${colour}`}>
      <span aria-hidden="true">{isPositive ? '↑' : '↓'}</span>
      {Math.abs(trend).toFixed(1)}{label ? ` ${label}` : '%'}
    </span>
  );
}

/**
 * A single headline number. It fills its parent, so it sits flush inside a
 * dashboard widget card rather than drawing a second card of its own.
 */
export function KpiCard({ title, value, unit, trend, trendLabel, caption, icon, badge, status, loading = false }: Props) {
  return (
    <div className="flex h-full flex-col justify-between p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-neutral-400">{title}</p>
        {icon && (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500/10 text-teal-400 ring-1 ring-teal-500/20">
            {icon}
          </span>
        )}
      </div>

      {loading ? (
        <div className="space-y-2">
          <div className="h-8 w-20 animate-pulse rounded bg-neutral-800" />
          <div className="h-3 w-32 animate-pulse rounded bg-neutral-800/70" />
        </div>
      ) : (
        <div>
          <p className="flex items-baseline gap-1 text-3xl font-semibold tracking-tight text-white tabular-nums">
            {typeof value === 'number' ? value.toLocaleString() : value}
            {unit && <span className="text-base font-normal text-neutral-500">{unit}</span>}
          </p>
          <div className="mt-1 flex min-h-[20px] items-center gap-2">
            {trend !== undefined && <TrendBadge trend={trend} label={trendLabel} />}
            {caption && <span className="truncate text-xs text-neutral-500">{caption}</span>}
            {badge}
          </div>
          {status && <div className="mt-1">{status}</div>}
        </div>
      )}
    </div>
  );
}
