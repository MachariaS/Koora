'use client';

import { describeItem, isSensitive, summariseItems } from '@koora/agent/layout';
import { cardAfter } from '@/lib/widgets/cardSummary';
import type { VersionView } from './agentApi';
import { CardSummary, useFieldLabels } from './CardSummary';

interface Props {
  version: VersionView;
  message: string;
  selected: string[];
  onToggle: (itemId: string) => void;
  onApply: (itemIds?: string[]) => void;
  onReject: () => void;
  busy: boolean;
  error: string | null;
  /** At the Suggest level the person makes the changes themselves. */
  readOnly?: boolean;
  /** Opens the copilot to change the proposal in words. */
  onAsk: () => void;
  /** Opens the one proposed card in the settings panel, when there is just one. */
  onAdjust?: () => void;
  /** The settings panel is open and applies the change from there. */
  adjusting?: boolean;
}

/** More cards than this and each summary starts folded. */
const OPEN_SUMMARIES = 2;
const QUIET_BUTTON =
  'h-9 rounded-xl border border-neutral-800 px-3 text-xs font-medium text-neutral-300 hover:border-neutral-700 hover:text-white disabled:opacity-50';

const KIND_STYLE: Record<string, string> = {
  add: 'bg-emerald-500/15 text-emerald-300',
  update: 'bg-amber-500/15 text-amber-300',
  remove: 'bg-red-500/15 text-red-300',
  propose_metric: 'bg-sky-500/15 text-sky-300',
  schedule_report: 'bg-violet-500/15 text-violet-300',
};

const KIND_LABEL: Record<string, string> = {
  add: 'New',
  update: 'Changed',
  remove: 'Removed',
  propose_metric: 'Metric',
  schedule_report: 'Email',
};

/** The agent's proposed changes, shown above the canvas while it previews them. */
export function ChangePreview({
  version,
  message,
  selected,
  onToggle,
  onApply,
  onReject,
  busy,
  error,
  readOnly = false,
  onAsk,
  onAdjust,
  adjusting = false,
}: Props) {
  const fields = useFieldLabels();
  const cards = version.items.filter((i) => cardAfter(i)?.widgetType === 'custom-card').length;
  const pending = version.items.filter((i) => version.pendingItemIds.includes(i.id));
  const blocked = version.items.filter((i) => !i.applicable);
  const allSelected = pending.length > 0 && pending.every((i) => selected.includes(i.id));

  return (
    <section
      aria-label="Proposed changes"
      className="rounded-2xl border border-teal-500/30 bg-gradient-to-b from-teal-500/10 to-neutral-950 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-teal-400/80">
            {readOnly ? 'Suggestion' : 'Preview'}
            {version.newDashboardName ? ` · new dashboard "${version.newDashboardName}"` : ''}
          </p>
          <p className="mt-1 text-sm text-neutral-200">{message || summariseItems(version.items)}</p>
          <p className="mt-1 text-xs text-neutral-500">“{version.prompt}”</p>
        </div>
        {readOnly ? (
          <div className="flex shrink-0 items-center gap-3">
            <span className="text-xs text-neutral-500">Your level is Suggest: make these changes yourself.</span>
            <button onClick={onAsk} disabled={busy} className={QUIET_BUTTON}>
              Ask for a change
            </button>
            <button
              onClick={onReject}
              disabled={busy}
              className="h-9 rounded-xl border border-neutral-800 px-3 text-xs font-medium text-neutral-300 hover:border-neutral-700 hover:text-white disabled:opacity-50"
            >
              Dismiss
            </button>
          </div>
        ) : adjusting ? (
          <span className="text-xs text-neutral-400">Check and apply it in the settings panel.</span>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button onClick={onAsk} disabled={busy} className={QUIET_BUTTON}>
              Ask for a change
            </button>
            {onAdjust && (
              <button onClick={onAdjust} disabled={busy} className={QUIET_BUTTON}>
                Card settings
              </button>
            )}
            <button
              onClick={onReject}
              disabled={busy}
              className="h-9 rounded-xl border border-neutral-800 px-3 text-xs font-medium text-neutral-300 hover:border-neutral-700 hover:text-white disabled:opacity-50"
            >
              Reject
            </button>
            {!allSelected && (
              <button
                onClick={() => onApply(selected.filter((id) => version.pendingItemIds.includes(id)))}
                disabled={busy || selected.length === 0}
                className="h-9 rounded-xl border border-teal-500/40 px-3 text-xs font-semibold text-teal-300 hover:bg-teal-500/10 disabled:opacity-50"
              >
                Apply selected ({selected.length})
              </button>
            )}
            <button
              onClick={() => onApply()}
              disabled={busy || pending.length === 0}
              className="h-9 rounded-xl bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
            >
              {busy ? 'Applying…' : `Apply all (${pending.length})`}
            </button>
          </div>
        )}
      </div>

      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {version.items.map((item) => {
          const isPending = version.pendingItemIds.includes(item.id);
          const applied = version.appliedItemIds.includes(item.id);
          return (
            <li key={item.id} className="rounded-lg border border-neutral-800 bg-neutral-900/60">
              <label
                className={[
                  'flex items-center gap-2 px-2.5 py-1.5 text-xs',
                  isPending ? 'cursor-pointer' : 'opacity-60',
                ].join(' ')}
              >
                <input
                  type="checkbox"
                  hidden={readOnly}
                  className="accent-teal-500"
                  checked={applied || selected.includes(item.id)}
                  disabled={!isPending || busy || adjusting}
                  onChange={() => onToggle(item.id)}
                />
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${KIND_STYLE[item.kind] ?? ''}`}>
                  {KIND_LABEL[item.kind] ?? item.kind}
                </span>
                <span className="min-w-0 flex-1 truncate text-neutral-200">{describeItem(item)}</span>
                {applied ? (
                  <span className="text-[10px] text-emerald-400">Applied</span>
                ) : isSensitive(item) ? (
                  <span className="text-[10px] text-amber-400" title="Always needs your review">
                    Review
                  </span>
                ) : null}
              </label>
              {cardAfter(item)?.widgetType === 'custom-card' && (
                <details open={cards <= OPEN_SUMMARIES} className="border-t border-neutral-800/70 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-[11px] text-neutral-500 hover:text-neutral-300">What it shows</summary>
                  <div className="mt-1.5">
                    <CardSummary item={item} fields={fields} />
                  </div>
                </details>
              )}
            </li>
          );
        })}
      </ul>

      {blocked.length > 0 && (
        <p className="mt-2 text-xs text-neutral-500">
          {blocked.length} change{blocked.length > 1 ? 's' : ''} can’t be applied here yet.
        </p>
      )}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
    </section>
  );
}
