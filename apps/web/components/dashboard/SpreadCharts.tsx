'use client';

// The step 3 charts of F11: how single values are spread. The server sends
// bins, quartiles or rounded dots, never a person's record, so there is
// nothing here to click through to. Plain HTML, so a PDF or a share link shows
// the same thing as the dashboard.

import type { MetricResult } from '@koora/analytics';
import { MIN_GROUP_SIZE } from '@koora/analytics/src/flow';
import { niceStep, type Spread, type SpreadBin } from '@koora/analytics/src/spread';
import { formatVisualValue } from '@koora/agent/visual';
import { filterValueLabel } from '@/lib/widgets/query';

type ValueFormat = MetricResult['valueFormat'];

const FEW = `1 to ${MIN_GROUP_SIZE - 1}`;

/** Round numbers that cover the values, for an axis of about `count` steps. */
export function axisTicks(low: number, high: number, count = 4): number[] {
  if (!(high > low)) {
    const pad = Math.abs(low) * 0.1 || 1;
    return axisTicks(low - pad, high + pad, count);
  }
  const step = niceStep((high - low) / count);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/** What a histogram column covers, in words. */
export function binLabel(bin: SpreadBin, format: ValueFormat): string {
  const from = formatVisualValue(bin.from, format);
  const to = formatVisualValue(bin.to, format);
  if (bin.open === 'below') return bin.from === bin.to ? `${to} and below` : `Below ${to}`;
  if (bin.open === 'above') return `${from} and above`;
  return bin.from === bin.to ? from : `${from} to under ${to}`;
}

const binCount = (bin: SpreadBin) => (bin.count === null ? FEW : bin.count.toLocaleString('en-US'));

function Histogram({ bins, format, color, showValues }: { bins: SpreadBin[]; format: ValueFormat; color: string; showValues: boolean }) {
  const most = Math.max(1, ...bins.map((b) => b.count ?? 0));
  // Labels thin out before they collide.
  const every = Math.ceil(bins.length / 7);
  return (
    <div className="mt-4 flex min-h-[120px] flex-1 flex-col" role="img" aria-label={`Histogram. ${bins.map((b) => `${binLabel(b, format)}: ${binCount(b)}`).join('; ')}`}>
      <div className="flex min-h-0 flex-1 items-end gap-[2px] border-b border-neutral-700">
        {bins.map((b) => (
          <div key={b.from} title={`${binLabel(b, format)}: ${binCount(b)} ${b.count === 1 ? 'record' : 'records'}`} className="flex h-full min-w-0 flex-1 flex-col justify-end hover:bg-white/[0.04]">
            {showValues && b.count !== 0 && <span className="truncate text-center text-[10px] tabular-nums text-neutral-400">{b.count ?? '<5'}</span>}
            <div
              className="shrink-0 rounded-t"
              style={
                b.count === null
                  ? { height: 6, border: `1px dashed ${color}`, borderBottom: 0 }
                  : { height: `${(b.count / most) * 85}%`, backgroundColor: color }
              }
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] text-[10px] tabular-nums text-neutral-500" aria-hidden>
        {bins.map((b, i) => (
          <span key={b.from} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">
            {i % every === 0 ? `${b.open === 'below' ? '≤ ' : ''}${formatVisualValue(b.open === 'below' ? b.to : b.from, format, true)}${b.open === 'above' ? '+' : ''}` : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

function BoxPlot({ boxes, format, color, showValues }: { boxes: NonNullable<Spread['boxes']>; format: ValueFormat; color: string; showValues: boolean }) {
  const ticks = axisTicks(Math.min(...boxes.map((b) => b.p10)), Math.max(...boxes.map((b) => b.p90)));
  const low = ticks[0]!;
  const range = ticks.at(-1)! - low;
  const at = (v: number) => `${((v - low) / range) * 100}%`;
  const value = (v: number) => formatVisualValue(v, format);
  return (
    <div className="mt-4 min-h-0 flex-1 overflow-auto">
      <ul className="space-y-1.5">
        {boxes.map((b) => {
          const name = filterValueLabel(b.label);
          const text = `${name} (${b.n} records): middle value ${value(b.median)}; half are from ${value(b.q1)} to ${value(b.q3)}; the middle 80% from ${value(b.p10)} to ${value(b.p90)}`;
          return (
            <li key={b.label} title={text} className="flex items-center gap-2 rounded hover:bg-white/[0.04]">
              <span className="sr-only">{text}</span>
              <span aria-hidden className="w-20 shrink-0 truncate text-xs text-neutral-400">{name}</span>
              <span aria-hidden className="relative h-5 flex-1">
                <span className="absolute top-1/2 h-px bg-neutral-400" style={{ left: at(b.p10), right: `calc(100% - ${at(b.p90)})` }} />
                <span className="absolute inset-y-1 w-px bg-neutral-400" style={{ left: at(b.p10) }} />
                <span className="absolute inset-y-1 w-px bg-neutral-400" style={{ left: at(b.p90) }} />
                <span className="absolute inset-y-0.5 min-w-[2px] rounded-sm" style={{ left: at(b.q1), right: `calc(100% - ${at(b.q3)})`, backgroundColor: color }} />
                <span className="absolute inset-y-0 -ml-px w-0.5 bg-white" style={{ left: at(b.median) }} />
              </span>
              {showValues && <span aria-hidden className="w-14 shrink-0 text-right text-xs tabular-nums text-neutral-400">{formatVisualValue(b.median, format, true)}</span>}
            </li>
          );
        })}
      </ul>
      <div aria-hidden className="mt-1 flex gap-2 text-[10px] tabular-nums text-neutral-500">
        <span className="w-20 shrink-0" />
        <span className="relative h-4 flex-1 border-t border-neutral-800">
          {ticks.map((t) => <span key={t} className="absolute top-0.5 -translate-x-1/2" style={{ left: at(t) }}>{formatVisualValue(t, format, true)}</span>)}
        </span>
        {showValues && <span className="w-14 shrink-0" />}
      </div>
    </div>
  );
}

/** Pearson's r in words. It says how closely two numbers move together, never that one causes the other. */
export function correlationText(r: number): string {
  const size = Math.abs(r);
  if (size < 0.2) return 'The two hardly move together';
  const strength = size < 0.4 ? 'a weak' : size < 0.7 ? 'a moderate' : 'a strong';
  return `${r > 0 ? 'Higher goes with higher' : 'Higher goes with lower'}: ${strength} link (r = ${r.toFixed(2)})`;
}

function Scatter({ spread, title, format, color }: { spread: Spread; title: string; format: ValueFormat; color: string }) {
  const points = spread.points!;
  const x = spread.x!;
  const xs = axisTicks(Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)));
  const ys = axisTicks(Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y)));
  const at = (v: number, ticks: number[]) => ((v - ticks[0]!) / (ticks.at(-1)! - ticks[0]!)) * 100;
  const summary = spread.correlation === undefined ? '' : correlationText(spread.correlation);
  return (
    <figure className="mt-4 flex min-h-[140px] flex-1 flex-col" aria-label={`Scatter of ${title} against ${x.label}, ${spread.count} records. ${summary}`}>
      <div aria-hidden className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-x-1.5 pr-2">
        <div className="flex flex-col-reverse justify-between text-right text-[10px] leading-none tabular-nums text-neutral-500">
          {ys.map((t) => <span key={t} className="-my-[5px]">{formatVisualValue(t, format, true)}</span>)}
        </div>
        <div className="relative border-b border-l border-neutral-700">
          {points.map((p) => {
            const size = 8 + Math.min(8, (p.n - 1) * 2);
            return (
              <span
                key={`${p.x}|${p.y}`}
                title={`${x.label}: about ${formatVisualValue(p.x, x.format)}\n${title}: about ${formatVisualValue(p.y, format)}${p.n > 1 ? `\n${p.n} records` : ''}`}
                className="absolute rounded-full ring-1 ring-neutral-900"
                style={{ width: size, height: size, left: `calc(${at(p.x, xs)}% - ${size / 2}px)`, bottom: `calc(${at(p.y, ys)}% - ${size / 2}px)`, backgroundColor: color, opacity: 0.8 }}
              />
            );
          })}
        </div>
        {/* Placed at its own value, so a dot reads straight down to the scale. */}
        <div className="relative col-start-2 mt-1 h-3.5 text-[10px] leading-none tabular-nums text-neutral-500">
          {xs.map((t) => <span key={t} className="absolute -translate-x-1/2" style={{ left: `${at(t, xs)}%` }}>{formatVisualValue(t, x.format, true)}</span>)}
        </div>
      </div>
      <figcaption className="mt-1 text-center text-[11px] text-neutral-500">{x.label} →{summary && <span className="block text-neutral-400">{summary}</span>}</figcaption>
    </figure>
  );
}

/** What the chart leaves out to protect people, so a missing group is never mistaken for an empty one. */
export function spreadNote(spread: Spread): string {
  const records = `${spread.count.toLocaleString('en-US')} ${spread.count === 1 ? 'record' : 'records'}`;
  if (spread.kind === 'box') {
    const hidden = spread.hiddenGroups ? ` ${spread.hiddenGroups} ${spread.hiddenGroups === 1 ? 'group' : 'groups'} under ${MIN_GROUP_SIZE} hidden.` : '';
    return `${records}. Bar: the middle half. Line: the middle 80%. White mark: the middle value.${hidden}`;
  }
  if (spread.kind === 'histogram') {
    const joined = spread.bins?.some((b) => b.open || b.count === null);
    return `${records}.${joined ? ` Columns under ${MIN_GROUP_SIZE} are joined at the ends or dashed.` : ''}`;
  }
  return `${records} with both numbers. Values are rounded.`;
}

export function SpreadChart({ spread, title, format, color, showValues }: { spread: Spread; title: string; format: ValueFormat; color: string; showValues: boolean }) {
  if (spread.tooFew) {
    return (
      <p className="mt-4 text-sm text-neutral-500">
        {spread.kind === 'box' && spread.count >= MIN_GROUP_SIZE
          ? `Every group has fewer than ${MIN_GROUP_SIZE} records, too few to show without pointing at someone.`
          : `Fewer than ${MIN_GROUP_SIZE} records have ${spread.kind === 'scatter' ? 'both numbers' : 'a value'}, too few to show without pointing at someone.`}
      </p>
    );
  }
  return (
    <>
      {spread.kind === 'histogram' && spread.bins && <Histogram bins={spread.bins} format={format} color={color} showValues={showValues} />}
      {spread.kind === 'box' && spread.boxes && <BoxPlot boxes={spread.boxes} format={format} color={color} showValues={showValues} />}
      {spread.kind === 'scatter' && spread.points && spread.x && <Scatter spread={spread} title={title} format={format} color={color} />}
      <p className="mt-2 shrink-0 text-[11px] text-neutral-500">{spreadNote(spread)}</p>
    </>
  );
}
