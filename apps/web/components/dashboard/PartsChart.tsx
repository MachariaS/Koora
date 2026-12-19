'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { MetricResult } from '@koora/analytics';
import { OTHER_COLOR, PART_COLORS, formatVisualValue, type ResolvedVisual } from '@koora/agent/visual';
import { addsToSelection, partMenu, partOpacity, type ChartSelection } from '@/components/analytics/chartSelection';
import { filterValueLabel } from '@/lib/widgets/query';

interface Props extends ChartSelection {
  visual: ResolvedVisual;
  format: MetricResult['valueFormat'];
}

interface TooltipPayload {
  active?: boolean;
  payload?: Array<{ payload?: { label: string; text: string } }>;
}

function PartTooltip({ active, payload }: TooltipPayload) {
  const part = payload?.[0]?.payload;
  if (!active || !part) return null;
  return (
    <div className="rounded-lg border border-neutral-700/80 bg-neutral-900/95 px-3 py-2 shadow-xl backdrop-blur">
      <p className="text-xs text-neutral-400">{filterValueLabel(part.label)}</p>
      <p className="mt-0.5 text-sm font-semibold text-neutral-100">{part.text}</p>
    </div>
  );
}

/** A custom card's breakdown as parts of a whole: a donut, or one bar split into shares of 100%. */
export function PartsChart({ visual, format, selected, onSelect, onMenu }: Props) {
  const total = visual.points.reduce((sum, p) => sum + p.value, 0);
  const opacity = partOpacity(visual.points.map((p) => p.label), selected);
  const parts = visual.points.map((p, i) => {
    const share = total ? (p.value / total) * 100 : 0;
    const percent = share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
    return {
      ...p,
      share,
      percent,
      // A sixth named part is grey too: a repeated colour would read as the same group.
      color: (p.other ? undefined : PART_COLORS[i]) ?? OTHER_COLOR,
      opacity: opacity(p.label),
      text: `${formatVisualValue(p.value, format)} (${percent})`,
    };
  });
  const pick = (part: (typeof parts)[number], event: unknown) => {
    if (!part.other) onSelect?.(part.label, addsToSelection(event as MouseEvent));
  };

  const menuFor = (part: { label: string; other?: boolean }) => partMenu(part.other ? undefined : onMenu, part.label);

  const legend = (
    <ul className="min-w-0 flex-1 space-y-1">
      {parts.map((p) => {
        const row = (
          <>
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} />
            <span className="min-w-0 flex-1 truncate text-left text-neutral-300" title={filterValueLabel(p.label)}>{filterValueLabel(p.label)}</span>
            {visual.showValues && <span className="shrink-0 tabular-nums text-neutral-400">{formatVisualValue(p.value, format, true)}</span>}
            <span className="w-9 shrink-0 text-right tabular-nums text-neutral-500">{p.percent}</span>
          </>
        );
        const rowClass = 'flex w-full items-center gap-2 rounded px-1 py-0.5 text-xs';
        return (
          <li key={p.label} onContextMenu={menuFor(p)} style={{ opacity: p.opacity < 1 ? 0.6 : 1 }}>
            {onSelect && !p.other ? (
              <button
                type="button"
                aria-pressed={selected?.includes(p.label) ?? false}
                title={`Filter the dashboard by ${filterValueLabel(p.label)}`}
                onClick={(e) => pick(p, e)}
                className={`${rowClass} hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60`}
              >
                {row}
              </button>
            ) : (
              <div className={rowClass}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  if (visual.chart === 'share') {
    return (
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
        <div className="flex h-5 w-full shrink-0 gap-0.5 overflow-hidden rounded">
          {parts.map((p) => (
            <div
              key={p.label}
              title={`${filterValueLabel(p.label)}: ${p.text}`}
              onClick={(e) => pick(p, e)}
              onContextMenu={menuFor(p)}
              className={onSelect && !p.other ? 'cursor-pointer' : undefined}
              style={{ flexGrow: p.value, flexBasis: 0, minWidth: 2, backgroundColor: p.color, opacity: p.opacity }}
            />
          ))}
        </div>
        {legend}
      </div>
    );
  }

  return (
    <div className="mt-4 flex min-h-[120px] flex-1 items-center gap-4">
      <div className="h-full max-h-56 min-h-[120px] w-2/5 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={parts}
              dataKey="value"
              nameKey="label"
              innerRadius="60%"
              outerRadius="95%"
              paddingAngle={parts.length > 1 ? 2 : 0}
              startAngle={90}
              endAngle={-270}
              stroke="none"
              // Drawn at once, so a PDF never catches it half way.
              isAnimationActive={false}
              onClick={(_, i, e) => pick(parts[i]!, e)}
              onContextMenu={(_, i, e) => menuFor(parts[i]!)?.(e as unknown as React.MouseEvent)}
            >
              {parts.map((p) => (
                <Cell key={p.label} fill={p.color} fillOpacity={p.opacity} cursor={onSelect && !p.other ? 'pointer' : undefined} />
              ))}
            </Pie>
            <Tooltip content={<PartTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      {legend}
    </div>
  );
}
