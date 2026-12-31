'use client';

// The step 2 charts of F11, built on how headcount moves: a bridge from one
// month's headcount to the last, hires beside the attrition rate, and how many
// of each quarter's hires are still here. Drawn at once, so a PDF matches.

import { withAlpha } from '@/components/dashboard/MoreCharts';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** Mirrors FlowMonth and Cohort in @koora/analytics, which client code cannot import. */
export interface FlowMonth {
  month: string;
  start: number;
  hires: number;
  leavers: number;
  end: number;
  attritionRate: number | null;
}
export interface Cohort {
  label: string;
  size: number;
  retained: Array<number | null>;
  hidden: boolean;
}
export interface Cohorts {
  unit: 'quarter' | 'year';
  cohorts: Cohort[];
}

const TICK = { fill: '#737373', fontSize: 10 };
const LEVEL = '#0D9488';
const UP = '#3B82F6';
const DOWN = '#D97706';
const MIN_GROUP_SIZE = 5;

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const short = (month: string) => month.replace(/ (\d{2})(\d{2})$/, ' ’$2');

function Loading() {
  return <div className="h-full min-h-[160px] animate-pulse rounded-xl bg-neutral-800" />;
}

function Empty({ text }: { text: string }) {
  return <p className="flex h-full min-h-[120px] items-center justify-center text-sm text-neutral-500">{text}</p>;
}

interface Step {
  label: string;
  /** The invisible part a floating bar sits on. */
  base: number;
  /** The bar itself: a level, or the size of a month's change. */
  size: number;
  kind: 'level' | 'up' | 'down';
  text: string;
  tip: string[];
}

/** The steps of the bridge: the first level, each month's net change, the last level. */
export function bridgeSteps(data: FlowMonth[]): Step[] {
  if (!data.length) return [];
  const first = data[0]!;
  const last = data.at(-1)!;
  const steps: Step[] = [
    { label: 'Start', base: 0, size: first.start, kind: 'level', text: String(first.start), tip: [`Headcount before ${first.month}: ${first.start}`] },
  ];
  for (const m of data) {
    const net = m.hires - m.leavers;
    steps.push({
      label: short(m.month),
      base: Math.min(m.start, m.end),
      size: Math.abs(net),
      kind: net < 0 ? 'down' : 'up',
      text: signed(net),
      tip: [`${m.month}`, `Hires: ${m.hires}`, `Leavers: ${m.leavers}`, `Headcount at the end: ${m.end}`],
    });
  }
  steps.push({ label: 'End', base: 0, size: last.end, kind: 'level', text: String(last.end), tip: [`Headcount at the end of ${last.month}: ${last.end}`] });
  return steps;
}

function StepTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: Step }> }) {
  const step = payload?.[0]?.payload;
  if (!active || !step) return null;
  return (
    <div className="space-y-0.5 rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      {step.tip.map((line, i) => (
        <p key={line} className={i === 0 ? 'text-neutral-400' : 'font-medium text-neutral-100'}>{line}</p>
      ))}
    </div>
  );
}

/** How headcount got from the start of the period to its end, month by month (a waterfall). */
export function HeadcountBridgeChart({ data, loading = false }: { data: FlowMonth[]; loading?: boolean }) {
  if (loading) return <Loading />;
  if (!data.length) return <Empty text="No headcount to show for this period." />;
  const steps = bridgeSteps(data);
  const colour = { level: LEVEL, up: UP, down: DOWN } as const;
  const first = data[0]!;
  const last = data.at(-1)!;
  const hires = data.reduce((n, m) => n + m.hires, 0);
  const leavers = data.reduce((n, m) => n + m.leavers, 0);
  return (
    <div className="flex h-full min-h-[160px] w-full flex-col">
      <p className="text-xs text-neutral-400">
        {first.start} → {last.end}: <span className="text-neutral-200">+{hires} hires</span>, <span className="text-neutral-200">−{leavers} leavers</span>
      </p>
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={steps} margin={{ top: 18, right: 8, bottom: 0, left: -12 }} barCategoryGap="18%">
            <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
            <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} interval={0} minTickGap={0} />
            <YAxis tick={TICK} axisLine={false} tickLine={false} width={40} allowDecimals={false} />
            <Tooltip content={<StepTooltip />} cursor={{ fill: 'rgba(163,163,163,0.08)' }} />
            <Bar dataKey="base" stackId="w" fill="transparent" isAnimationActive={false} />
            <Bar dataKey="size" stackId="w" radius={[3, 3, 3, 3]} isAnimationActive={false}>
              {steps.map((s) => (
                <Cell key={s.label} fill={colour[s.kind]} />
              ))}
              <LabelList dataKey="text" position="top" style={{ fill: '#a3a3a3', fontSize: 10 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-1 flex gap-4 text-[11px] text-neutral-500" aria-hidden>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: LEVEL }} />Headcount</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: UP }} />Grew (+)</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ backgroundColor: DOWN }} />Shrank (−)</span>
      </p>
    </div>
  );
}

function MonthTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: FlowMonth }> }) {
  const m = payload?.[0]?.payload;
  if (!active || !m) return null;
  return (
    <div className="space-y-0.5 rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      <p className="text-neutral-400">{m.month}</p>
      <p className="font-medium text-neutral-100">Hires: {m.hires}</p>
      <p className="font-medium text-neutral-100">Leavers: {m.leavers}</p>
      <p className="font-medium text-neutral-100">Attrition rate: {m.attritionRate === null ? 'no one employed' : `${m.attritionRate}%`}</p>
    </div>
  );
}

/**
 * Hires as columns and the attrition rate as a line, each on its own scale in
 * its own panel over the same months, so neither number is read off the
 * other's axis.
 */
export function HiresAttritionRateChart({ data, loading = false }: { data: FlowMonth[]; loading?: boolean }) {
  if (loading) return <Loading />;
  if (!data.length) return <Empty text="No hires or leavers to show for this period." />;
  const rows = data.map((m) => ({ ...m, label: short(m.month) }));
  const margin = { top: 14, right: 8, bottom: 0, left: -12 };
  return (
    <div className="flex h-full min-h-[200px] w-full flex-col gap-1">
      <p className="text-[11px] font-medium text-neutral-400"><span className="mr-1.5 inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: UP }} />Hires</p>
      <div className="min-h-0 flex-[3]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={margin} syncId="hires-attrition">
            <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
            <XAxis dataKey="label" hide />
            <YAxis tick={TICK} axisLine={false} tickLine={false} width={40} allowDecimals={false} />
            <Tooltip content={<MonthTooltip />} cursor={{ fill: 'rgba(163,163,163,0.08)' }} />
            <Bar dataKey="hires" fill={UP} radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false}>
              <LabelList dataKey="hires" position="top" style={{ fill: '#a3a3a3', fontSize: 10 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] font-medium text-neutral-400"><span className="mr-1.5 inline-block h-0.5 w-3 align-middle" style={{ backgroundColor: DOWN }} />Attrition rate, % of headcount that month</p>
      <div className="min-h-0 flex-[2]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={margin} syncId="hires-attrition">
            <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
            <XAxis dataKey="label" tick={TICK} axisLine={false} tickLine={false} minTickGap={8} />
            <YAxis tick={TICK} axisLine={false} tickLine={false} width={40} tickFormatter={(v: number) => `${v}%`} />
            <Tooltip content={<MonthTooltip />} cursor={{ stroke: '#525252' }} />
            <Line type="linear" dataKey="attritionRate" stroke={DOWN} strokeWidth={2} dot={{ r: 3, fill: DOWN, strokeWidth: 0 }} isAnimationActive={false} connectNulls={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Each quarter's or year's hires as a row, and the share still here at the end of every period since. */
export function RetentionCohortsChart({ data: result, loading = false }: { data: Cohorts | null; loading?: boolean }) {
  if (loading) return <Loading />;
  const data = result?.cohorts ?? [];
  const unit = result?.unit === 'year' ? 'yr' : 'qtr';
  if (!data.some((c) => c.size > 0)) return <Empty text="No hires with a start date in this period." />;
  const width = Math.max(...data.map((c) => c.retained.length));
  return (
    <div className="h-full min-h-0 overflow-auto">
      <table className="w-full border-separate border-spacing-[2px] text-[11px] tabular-nums">
        <thead>
          <tr className="text-neutral-400">
            <th scope="col" className="sticky left-0 top-0 z-20 bg-neutral-900 pr-2 text-left font-medium">Hired in</th>
            <th scope="col" className="sticky top-0 z-10 bg-neutral-900 px-1 text-right font-medium">Hires</th>
            {Array.from({ length: width }, (_, k) => (
              <th key={k} scope="col" className="sticky top-0 z-10 bg-neutral-900 px-1 text-center font-medium">{k === 0 ? `Same ${unit}` : `+${k} ${unit}`}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((c) => (
            <tr key={c.label}>
              <th scope="row" className="sticky left-0 z-10 bg-neutral-900 pr-2 text-left font-normal text-neutral-300">{c.label}</th>
              <td className="px-1 text-right text-neutral-400">{c.size}</td>
              {c.hidden || !c.size ? (
                <td colSpan={width} className="px-1 text-left text-neutral-500">
                  {c.size ? `Fewer than ${MIN_GROUP_SIZE} hires, so not shown` : 'No hires'}
                </td>
              ) : (
                Array.from({ length: width }, (_, k) => {
                  const v = c.retained[k];
                  if (v === undefined) return <td key={k} />;
                  const shade = v === null ? 0 : v / 100;
                  return (
                    <td
                      key={k}
                      title={v === null ? undefined : `${c.label}: ${v}% of ${c.size} hires still here`}
                      className="h-7 min-w-[2.75rem] rounded-sm px-1 text-center"
                      style={{ backgroundColor: withAlpha(LEVEL, 0.15 + shade * 0.85), color: shade > 0.55 ? '#ffffff' : '#d4d4d4' }}
                    >
                      {v === null ? '–' : `${v}%`}
                    </td>
                  );
                })
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[10px] text-neutral-500">The latest column is measured today. {result?.unit === 'year' ? 'Years' : 'Quarters'} with fewer than {MIN_GROUP_SIZE} hires are hidden so no one person can be picked out.</p>
    </div>
  );
}
