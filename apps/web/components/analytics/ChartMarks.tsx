import { ReferenceDot } from 'recharts';
import type { ChartMark, MarkKind } from '@koora/agent/chart-insights';
import { filterValueLabel } from '@/lib/widgets/query';

/** Each kind has its own sign, so the marks never rely on colour. */
const SIGNS: Record<MarkKind, React.ReactNode> = {
  unusual: <path d="M0-3.4V.6M0 3.2v.2" />,
  shift: <path d="M-3.4 2.2H0V-2.2H3.4" />,
  high: <path d="M-2.8 1.4 0-1.6 2.8 1.4" />,
  low: <path d="M-2.8-1.4 0 1.6 2.8-1.4" />,
};

const Sign = ({ kind }: { kind: MarkKind }) => (
  <>
    <circle r={7} fill="#171717" stroke="#e5e5e5" strokeWidth={1.25} />
    <g fill="none" stroke="#e5e5e5" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      {SIGNS[kind]}
    </g>
  </>
);

/** The sign on its own, for tooltips and charts drawn as HTML. */
export const MarkSign = ({ kind }: { kind: MarkKind }) => (
  <svg aria-hidden viewBox="-8 -8 16 16" className="h-3.5 w-3.5 shrink-0">
    <Sign kind={kind} />
  </svg>
);

/** Room to leave above a Recharts chart that has marks. */
export const MARK_ROOM = 20;

/** The signs over a Recharts chart by period (D3.3). `lift` clears the value labels. */
export const markDots = (marks: ChartMark[], lift = 0) =>
  marks.map((m) => (
    <ReferenceDot
      key={`mark-${m.label}`}
      x={m.label}
      y={m.value}
      ifOverflow="visible"
      shape={(p: { cx?: number; cy?: number }) =>
        p.cx === undefined || p.cy === undefined ? <g /> : (
          <g transform={`translate(${p.cx} ${(p.cy ?? 0) - 12 - lift})`} pointerEvents="none">
            <Sign kind={m.kind} />
          </g>
        )
      }
    />
  ));

/** The reason for a mark, inside a chart's tooltip. */
export function MarkNote({ mark }: { mark?: ChartMark }) {
  if (!mark) return null;
  return (
    <p className="mt-1.5 flex max-w-[15rem] items-start gap-1.5 whitespace-normal text-xs leading-snug text-neutral-200">
      <MarkSign kind={mark.kind} />
      <span>{mark.note}</span>
    </p>
  );
}

/** Every reason as text: for screen readers, and on paper, where nothing can be hovered. */
export function MarkList({ marks }: { marks: ChartMark[] }) {
  if (!marks.length) return null;
  return (
    <ul aria-label="Worth a look" className="sr-only print:not-sr-only print:mt-2 print:space-y-0.5 print:text-[11px] print:text-neutral-400">
      {marks.map((m) => (
        <li key={m.label}>
          {filterValueLabel(m.label)}: {m.note}
        </li>
      ))}
    </ul>
  );
}
