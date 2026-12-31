'use client';

// The step 1 charts of F11: a funnel, a gauge, a heatmap and a treemap. Each
// draws numbers Koora already works out, and each is plain HTML or SVG drawn
// at once, so a PDF or a share link shows the same thing as the dashboard.

import { ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import type { MetricResult } from '@koora/analytics';
import { OTHER_COLOR, formatVisualValue, type ResolvedSplit, type ResolvedVisual } from '@koora/agent/visual';
import { meetsTarget, type Target } from '@koora/agent/target';
import { addsToSelection, partMenu, partOpacity, type ChartSelection, type SelectPart } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';

type ValueFormat = MetricResult['valueFormat'];

/** Mirrors EMPTY_SPLIT_LABEL in @koora/analytics, which client code cannot import. It is not a value to filter by. */
const EMPTY_LABEL = 'Not set';

const percent = (part: number, whole: number): string => {
  const share = whole ? (part / whole) * 100 : 0;
  return share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
};

/** A part drawn as HTML: a button where it filters the dashboard, otherwise a plain row. */
function partProps(label: string, { onSelect, onMenu, onExplain }: ChartSelection, other?: boolean) {
  const canPick = !other && label !== EMPTY_LABEL;
  return {
    onClick: canPick && (onSelect || onExplain) ? (e: React.MouseEvent) => (onSelect ? onSelect(label, addsToSelection(e)) : onExplain?.(label)) : undefined,
    onContextMenu: canPick ? partMenu(onMenu, label) : undefined,
    clickable: canPick && Boolean(onSelect || onExplain),
  };
}

/** Stages from the largest down, each with its share of the first and the drop from the one before. */
export function FunnelChart({ visual, format, ...selection }: { visual: ResolvedVisual; format: ValueFormat } & ChartSelection) {
  const { points, colors, showValues } = visual;
  const first = points[0]?.value ?? 0;
  const opacity = partOpacity(points.map((p) => p.label), selection.selected);
  return (
    <ol className="mt-4 flex-1 space-y-1 overflow-auto" aria-label="Funnel">
      {points.map((p, i) => {
        const before = points[i - 1];
        const drop = before && before.value > 0 ? Math.round(((before.value - p.value) / before.value) * 100) : null;
        const { onClick, onContextMenu, clickable } = partProps(p.label, selection);
        const name = filterValueLabel(p.label);
        const text = `${formatVisualValue(p.value, format)} (${percent(p.value, first)} of ${filterValueLabel(points[0]!.label)})`;
        return (
          <li key={p.label} style={{ opacity: opacity(p.label) < 1 ? 0.6 : 1 }}>
            {drop !== null && drop !== 0 && (
              <p className="pl-[5.5rem] text-[10px] leading-4 text-neutral-500">{drop > 0 ? `↓ ${drop}% drop` : `↑ ${-drop}% more`}</p>
            )}
            <button
              type="button"
              disabled={!clickable}
              aria-pressed={selection.onSelect ? (selection.selected?.includes(p.label) ?? false) : undefined}
              aria-label={`${name}: ${text}`}
              title={`${name}: ${text}`}
              onClick={onClick}
              onContextMenu={onContextMenu}
              className="flex w-full items-center gap-2 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 enabled:hover:bg-white/[0.04]"
            >
              <span className="w-20 shrink-0 truncate text-xs text-neutral-400">{name}</span>
              <span className="flex h-5 flex-1 justify-center">
                <span
                  className="h-full rounded-sm"
                  style={{
                    width: first > 0 ? `${Math.max(1.5, (Math.max(0, p.value) / first) * 100)}%` : '0%',
                    backgroundColor: colors[Math.min(i, colors.length - 1)],
                    opacity: opacity(p.label) < 1 ? 0.5 : 1,
                  }}
                />
              </span>
              {showValues && (
                <span className="w-[4.5rem] shrink-0 text-right text-xs tabular-nums text-neutral-400">
                  {formatVisualValue(p.value, format, true)} <span className="text-neutral-500">{percent(p.value, first)}</span>
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** A round number just above `n`, so the dial ends on a value people can read. */
export function gaugeMax(value: number, target: number, format: ValueFormat): number {
  const top = Math.max(value, target, 0);
  if (format === 'percent' && top <= 100) return 100;
  if (top <= 0) return 1;
  const raw = top * 1.2;
  const step = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * step).find((m) => m >= raw) ?? raw;
  return nice;
}

/** One number on a half dial from 0, with the target marked on it. */
export function GaugeChart({ value, target, format, color }: { value: number; target: Target; format: ValueFormat; color: string }) {
  const max = gaugeMax(value, target.value, format);
  const share = (n: number) => Math.min(1, Math.max(0, n / max));
  // Angles run from the left (180°) round the top to the right (0°).
  const point = (fraction: number, radius: number) => {
    const angle = Math.PI * (1 - fraction);
    return { x: 50 + radius * Math.cos(angle), y: 50 - radius * Math.sin(angle) };
  };
  const arc = (to: number) => {
    const end = point(to, 40);
    return `M 10 50 A 40 40 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };
  const filled = share(value);
  const mark = share(target.value);
  const inner = point(mark, 32);
  const outer = point(mark, 48);
  const met = meetsTarget(value, target);
  const label = `${formatVisualValue(value, format)} against a target of ${formatVisualValue(target.value, format)} (${met ? 'on target' : 'off target'})`;
  return (
    <figure className="mt-3 flex min-h-[120px] flex-1 flex-col items-center justify-center" aria-label={label} title={label}>
      <svg viewBox="0 0 100 62" className="w-full max-w-[16rem]" role="img" aria-hidden>
        <path d={arc(1)} fill="none" stroke="#262626" strokeWidth={9} strokeLinecap="round" />
        {filled > 0 && <path d={arc(filled)} fill="none" stroke={color} strokeWidth={9} strokeLinecap="round" />}
        <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="#e5e5e5" strokeWidth={1.5} strokeDasharray="2.5 1.5" />
        <text x={50} y={46} textAnchor="middle" className="fill-white" style={{ fontSize: 13, fontWeight: 700 }}>
          {formatVisualValue(value, format, true)}
        </text>
        <text x={10} y={60.5} textAnchor="middle" className="fill-neutral-500" style={{ fontSize: 4.5 }}>0</text>
        <text x={90} y={60.5} textAnchor="middle" className="fill-neutral-500" style={{ fontSize: 4.5 }}>{formatVisualValue(max, format, true)}</text>
      </svg>
      <figcaption className="mt-1 text-xs text-neutral-400">
        Target {formatVisualValue(target.value, format)}
        <span className="text-neutral-500"> · {target.better === 'lower' ? 'lower is better' : 'higher is better'}</span>
      </figcaption>
    </figure>
  );
}

/** Fades a #rrggbb colour alone, so the number written on it stays readable. */
export const withAlpha = (hex: string, alpha: number): string => `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

/** One hue from light to strong: how far a value sits between the smallest and the largest. */
export function heatShade(value: number | null, low: number, high: number): number | null {
  if (value === null) return null;
  if (high === low) return value === 0 ? 0 : 1;
  return (value - low) / (high - low);
}

/** Rows by columns, each cell shaded by its value. Any measure works, since nothing is added up. */
export function HeatmapChart({
  split,
  format,
  color,
  showValues,
  selected,
  onSelect,
  onMenu,
  selectedSeries,
  onSelectSeries,
}: { split: ResolvedSplit; format: ValueFormat; color: string; showValues: boolean; selectedSeries?: string[]; onSelectSeries?: SelectPart } & ChartSelection) {
  const values = split.rows.flatMap((r) => r.values.filter((v): v is number => v !== null));
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const header = (label: string, chosen: string[] | undefined, pick: SelectPart | undefined) => {
    const name = filterValueLabel(label);
    if (!pick || label === EMPTY_LABEL) return <span title={name}>{name}</span>;
    return (
      <button
        type="button"
        aria-pressed={chosen?.includes(label) ?? false}
        title={`Filter the dashboard by ${name}`}
        onClick={(e) => pick(label, addsToSelection(e))}
        className="max-w-full truncate rounded text-inherit hover:text-teal-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 aria-pressed:text-teal-300"
      >
        {name}
      </button>
    );
  };
  return (
    <div className="mt-4 min-h-0 flex-1 overflow-auto">
      <table className="w-full border-separate border-spacing-[2px] text-[11px] tabular-nums">
        <thead>
          <tr className="text-neutral-400">
            <td className="sticky left-0 top-0 z-20 bg-neutral-900" />
            {split.series.map((s) => (
              <th key={s.label} scope="col" className="sticky top-0 z-10 max-w-[6rem] truncate bg-neutral-900 px-1 pb-1 text-center font-medium">
                {header(s.label, selectedSeries, onSelectSeries)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {split.rows.map((r) => (
            <tr key={r.label} onContextMenu={partMenu(onMenu, r.label)}>
              <th scope="row" className="sticky left-0 z-10 max-w-[8rem] truncate bg-neutral-900 pr-2 text-left font-normal text-neutral-300">
                {header(r.label, selected, onSelect)}
              </th>
              {r.values.map((v, i) => {
                const shade = heatShade(v, low, high);
                const series = split.series[i]!.label;
                const text = v === null ? 'No records' : formatVisualValue(v, format);
                return (
                  <td
                    key={series}
                    title={`${filterValueLabel(r.label)} · ${filterValueLabel(series)}: ${text}`}
                    className="h-7 min-w-[2.5rem] rounded-sm px-1 text-center"
                    style={{
                      // The lightest step stays visible against the card, so a zero still reads as a cell.
                      backgroundColor: shade === null ? 'transparent' : withAlpha(color, 0.12 + shade * 0.88),
                      color: shade !== null && shade > 0.55 ? '#ffffff' : '#d4d4d4',
                      outline: shade === null ? '1px dashed #404040' : undefined,
                    }}
                  >
                    {showValues && v !== null ? formatVisualValue(v, format, true) : shade === null ? '–' : ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2 text-[10px] text-neutral-500" aria-hidden>
        <span>{formatVisualValue(low, format, true)}</span>
        <span className="h-2 w-24 rounded-sm" style={{ background: `linear-gradient(to right, ${color}1f, ${color})` }} />
        <span>{formatVisualValue(high, format, true)}</span>
      </div>
    </div>
  );
}

interface BoxProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  name?: string;
  value?: number;
  fill?: string;
  fade?: number;
  text?: string;
  onMenu?: (name: string, x: number, y: number) => void;
}

/** One box of the treemap, with its name and value where they fit. */
function Box({ x = 0, y = 0, width = 0, height = 0, name = '', fill, fade = 1, text, onMenu }: BoxProps) {
  if (width <= 0 || height <= 0) return null;
  const roomy = width > 46 && height > 30;
  return (
    <g
      onContextMenu={
        onMenu && name
          ? (e) => {
              e.preventDefault();
              onMenu(name, e.clientX, e.clientY);
            }
          : undefined
      }
    >
      <rect x={x} y={y} width={width} height={height} rx={3} fill={fill} fillOpacity={fade} stroke="#171717" strokeWidth={2} />
      {roomy && (
        <>
          <text x={x + 6} y={y + 14} fill="#ffffff" style={{ fontSize: 11, fontWeight: 600 }}>
            {name.length > width / 7 ? `${name.slice(0, Math.max(1, Math.floor(width / 7) - 1))}…` : name}
          </text>
          {height > 34 && (
            <text x={x + 6} y={y + 28} fill="#e5e5e5" style={{ fontSize: 10 }}>{text}</text>
          )}
        </>
      )}
    </g>
  );
}

function BoxTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload?: { name: string; tip: string } }> }) {
  const box = payload?.[0]?.payload;
  if (!active || !box) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{box.name}</p>
      <p className="mt-0.5 text-sm font-semibold text-neutral-100">{box.tip}</p>
    </div>
  );
}

/** Groups as boxes sized by their value, for more groups than a donut can name. */
export function TreemapChart({ visual, format, selected, onSelect, onMenu, onExplain }: { visual: ResolvedVisual; format: ValueFormat } & ChartSelection) {
  const total = visual.points.reduce((sum, p) => sum + p.value, 0);
  const opacity = partOpacity(visual.points.map((p) => p.label), selected);
  const color = visual.colors[1] ?? visual.colors[0]!;
  const data = visual.points.map((p) => ({
    name: filterValueLabel(p.label),
    label: p.label,
    other: p.other,
    value: p.value,
    fill: p.other ? OTHER_COLOR : color,
    fade: opacity(p.label),
    text: visual.showValues ? `${formatVisualValue(p.value, format, true)} · ${percent(p.value, total)}` : '',
    tip: `${formatVisualValue(p.value, format)} (${percent(p.value, total)})`,
  }));
  const find = (node: unknown) => data.find((d) => d.name === (node as { name?: string })?.name);
  return (
    <div className="mt-4 min-h-[120px] w-full flex-1" onContextMenu={onMenu ? (e) => e.preventDefault() : undefined}>
      <ResponsiveContainer width="100%" height="100%">
        <Treemap
          data={data}
          dataKey="value"
          nameKey="name"
          // Drawn at once, so a PDF never catches it half way.
          isAnimationActive={false}
          content={
            <Box
              onMenu={
                onMenu
                  ? (name, x, y) => {
                      const part = find({ name });
                      if (part && !part.other) onMenu(part.label, x, y);
                    }
                  : undefined
              }
            />
          }
          onClick={(node: unknown) => {
            const part = find(node);
            if (!part || part.other) return;
            if (onSelect) onSelect(part.label, false);
            else onExplain?.(part.label);
          }}
        >
          <Tooltip content={<BoxTooltip />} />
        </Treemap>
      </ResponsiveContainer>
      <ul className="sr-only">
        {data.map((d) => (
          <li key={d.label}>{d.name}: {d.tip}</li>
        ))}
      </ul>
      {onSelect && (
        <div role="group" aria-label="Filter the dashboard by" className="sr-only focus-within:not-sr-only focus-within:mt-2 focus-within:flex focus-within:flex-wrap focus-within:gap-1.5">
          {data.filter((d) => !d.other).map((d) => (
            <button
              key={d.label}
              type="button"
              aria-pressed={selected?.includes(d.label) ?? false}
              onClick={(e) => onSelect(d.label, addsToSelection(e))}
              className="rounded-lg border border-neutral-700 px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:ring-2 focus:ring-teal-500 aria-pressed:border-teal-500 aria-pressed:text-teal-300"
            >
              {d.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
