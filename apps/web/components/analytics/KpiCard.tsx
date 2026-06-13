'use client';

interface Props {
  title: string;
  value: number | string;
  unit?: string;
  trend?: number;
  trendLabel?: string;
  loading?: boolean;
}

function TrendBadge({ trend, label }: { trend: number; label?: string }) {
  const isPositive = trend >= 0;
  const colour = isPositive ? 'text-emerald-400' : 'text-red-400';
  const arrow = isPositive ? '↑' : '↓';
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${colour}`}>
      <span aria-hidden="true">{arrow}</span>
      {Math.abs(trend).toFixed(1)}{label ? ` ${label}` : '%'}
    </span>
  );
}

export function KpiCard({ title, value, unit, trend, trendLabel, loading = false }: Props) {
  if (loading) {
    return (
      <div className="rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800">
        <div className="h-4 w-24 animate-pulse rounded bg-neutral-800" />
        <div className="mt-4 h-9 w-20 animate-pulse rounded bg-neutral-800" />
        <div className="mt-3 h-3 w-16 animate-pulse rounded bg-neutral-800" />
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800">
      <p className="text-sm font-medium text-neutral-400">{title}</p>
      <p className="mt-3 text-4xl font-bold tracking-tight text-white">
        {typeof value === 'number' ? value.toLocaleString() : value}
        {unit && <span className="ml-1 text-xl font-normal text-neutral-500">{unit}</span>}
      </p>
      {trend !== undefined && (
        <div className="mt-2">
          <TrendBadge trend={trend} label={trendLabel} />
        </div>
      )}
    </div>
  );
}
