'use client';

import { useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { KpiCard } from './KpiCard';
import { HeadcountTrendChart, type TrendPoint } from './HeadcountTrendChart';
import { DepartmentBreakdownChart, type DeptPoint } from './DepartmentBreakdownChart';
import { PipelineFunnelChart, type FunnelPoint } from './PipelineFunnelChart';
import { HiresVsAttritionChart, type MonthlyHAPoint } from './HiresVsAttritionChart';
import { FilterBar, type FilterValues } from './FilterBar';
import { filtersToQuery } from '@/lib/widgets/query';
import { useDates } from '@/components/DatePrefsProvider';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface DashboardData {
  headcount: number;
  hiresByPeriod: number;
  attritionRate: number;
  /** Null when nothing was measured in the period (K7). */
  offerAcceptance: number | null;
  timeToFill: number | null;
  trend: TrendPoint[];
  pipeline: FunnelPoint[];
  deptBreakdown: DeptPoint[];
  monthlyHiresAttrition: MonthlyHAPoint[];
}

interface Props {
  initial: DashboardData;
  initialFilters: FilterValues;
  departments: string[];
  updatedAt: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function toIso(d: Date): string {
  return d.toISOString().split('T')[0];
}

function defaultFilters(): FilterValues {
  const now = new Date();
  const from = new Date(now);
  from.setDate(from.getDate() - 90);
  return {
    preset: '90d',
    from: toIso(from),
    to: toIso(now),
    departments: [],
    months: 12,
  };
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-neutral-900 p-6 ring-1 ring-neutral-800">
      <h3 className="mb-5 text-sm font-semibold text-neutral-300">{title}</h3>
      {children}
    </div>
  );
}

// ── DashboardClient ───────────────────────────────────────────────────────────

export function DashboardClient({ initial, initialFilters, departments, updatedAt }: Props) {
  const dates = useDates();
  const router = useRouter();
  const [data, setData] = useState<DashboardData>(initial);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<FilterValues>(initialFilters ?? defaultFilters());

  const handleApply = useCallback(
    async (values: FilterValues) => {
      setFilters(values);
      setLoading(true);

      // Update URL so the current view is bookmarkable
      const params = filtersToQuery(values);
      router.replace(`/dashboard?${params.toString()}`, { scroll: false });

      try {
        const res = await fetch(`/api/analytics?${params.toString()}`);
        if (!res.ok) throw new Error('Analytics fetch failed');
        const json = (await res.json()) as DashboardData;
        setData(json);
      } catch {
        // Keep previous data on error — user can retry via Apply
      } finally {
        setLoading(false);
      }
    },
    [router],
  );

  return (
    <div className="space-y-6">
      {/* Filter bar */}
      <FilterBar
        departments={departments}
        initial={filters}
        onApply={handleApply}
        loading={loading}
      />

      {/* KPI row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard title="Total Headcount" value={data.headcount} loading={loading} />
        <KpiCard
          title="Hires (period)"
          value={data.hiresByPeriod}
          loading={loading}
        />
        <KpiCard
          title="Attrition Rate"
          value={data.attritionRate}
          unit="%"
          loading={loading}
        />
        <KpiCard
          title="Offer Acceptance"
          value={data.offerAcceptance}
          unit="%"
          emptyCaption="No offers in this period"
          loading={loading}
        />
        <KpiCard
          title="Avg Time to Fill"
          value={data.timeToFill}
          unit="days"
          emptyCaption="No roles filled in this period"
          loading={loading}
        />
      </div>

      {/* Headcount trend — full width */}
      <ChartCard title="Headcount Trend">
        <HeadcountTrendChart data={data.trend} loading={loading} />
      </ChartCard>

      {/* Department breakdown + Pipeline funnel */}
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Headcount by Department">
          <DepartmentBreakdownChart data={data.deptBreakdown} loading={loading} />
        </ChartCard>
        <ChartCard title="Hiring Pipeline">
          <PipelineFunnelChart data={data.pipeline} loading={loading} />
        </ChartCard>
      </div>

      {/* Hires vs Attrition — full width */}
      <ChartCard title="Hires vs Departures">
        <HiresVsAttritionChart data={data.monthlyHiresAttrition} loading={loading} />
      </ChartCard>

      {/* Last-updated footnote */}
      <p className="text-right text-xs text-neutral-600">
        Data as of {dates.dateTime(updatedAt, 'medium')}
      </p>
    </div>
  );
}
