import type { TargetStatus } from '@koora/agent/target';

/**
 * Whether a number has reached its target (D2.6). An icon and words carry the
 * meaning; the colour only repeats it. Spans only, so it can sit in a button.
 */
export function TargetBadge({ status, targetLabel, line = false }: { status: TargetStatus; targetLabel: string; /** The chart marks the target with a dashed line, so show which line it is. */ line?: boolean }) {
  const { met, groups } = status;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      {met !== undefined && (
        <span className={`inline-flex items-center gap-1 whitespace-nowrap font-medium ${met ? 'text-emerald-400' : 'text-amber-400'}`}>
          <svg aria-hidden className="h-3 w-3 shrink-0" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            {met ? <path d="M2.5 6.5L5 9l4.5-6" /> : <path d="M6 2v4.5M6 9.5v.01" />}
          </svg>
          {met ? 'On target' : 'Off target'}
        </span>
      )}
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-neutral-400">
        {line && <span aria-hidden className="w-3.5 border-t border-dashed border-neutral-300" />}
        Target {targetLabel}
      </span>
      {groups && <span className="whitespace-nowrap text-neutral-500">{groups.met} of {groups.of} on target</span>}
    </span>
  );
}
