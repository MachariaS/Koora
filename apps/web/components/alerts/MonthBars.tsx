import type { AlertView } from '@koora/agent';
import { formatVisualValue } from '@koora/agent/visual';

const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Dec 2026" for 2026-12. */
const monthLabel = (month: string) => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

const STEP = 14;
const BAR = 9;
const HEIGHT = 52;

/** The year before an alert, month by month, with the alert's own month in colour. */
export function MonthBars({ months, format }: Pick<AlertView, 'months' | 'format'>) {
  const values = months.map((m) => m.value);
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  const y = (v: number) => (high === low ? HEIGHT : ((high - v) / (high - low)) * HEIGHT);
  const text = months.map((m) => `${monthLabel(m.month)}: ${formatVisualValue(m.value, format)}`);
  const last = months.length - 1;
  return (
    <figure className="w-[182px] shrink-0">
      <p className="text-right text-xs font-semibold tabular-nums text-neutral-100">{formatVisualValue(months[last]!.value, format)}</p>
      <svg role="img" aria-label={`Month by month. ${text.join('. ')}.`} viewBox={`0 0 ${months.length * STEP} ${HEIGHT + 2}`} className="mt-1 block w-full">
        {months.map((m, i) => {
          const [top, bottom] = [Math.min(y(m.value), y(0)), Math.max(y(m.value), y(0))];
          return (
            <g key={m.month}>
              <title>{text[i]}</title>
              <rect x={i * STEP} y={0} width={STEP} height={HEIGHT + 2} fill="transparent" />
              {/* A month of none still shows that it was there. */}
              <rect x={i * STEP + (STEP - BAR) / 2} y={top} width={BAR} height={Math.max(2, bottom - top)} rx={1.5} className={i === last ? 'fill-teal-400' : 'fill-neutral-600'} />
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex justify-between text-[10px] text-neutral-500">
        <span>{monthLabel(months[0]!.month)}</span>
        <span>{monthLabel(months[last]!.month)}</span>
      </figcaption>
    </figure>
  );
}
