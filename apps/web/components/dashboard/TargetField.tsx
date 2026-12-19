'use client';

import type { Target } from '@koora/agent/target';

/** What is typed so far; it becomes a target once the number is complete. */
export interface TargetDraft {
  value: string;
  better: Target['better'];
}

export const targetDraft = (target: Target | undefined, better: Target['better'] = 'higher'): TargetDraft => ({
  value: target ? String(target.value) : '',
  better: target?.better ?? better,
});

export function draftTarget({ value, better }: TargetDraft): Target | undefined {
  const number = value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(number) ? { value: number, better } : undefined;
}

const FIELD_CLASS =
  'w-full rounded-lg border border-neutral-700 bg-neutral-800 px-3 py-2 text-sm text-white focus:border-teal-500 focus:outline-none';

export function TargetField({ value, onChange, unit, hint }: { value: TargetDraft; onChange: (draft: TargetDraft) => void; unit?: string; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Target{unit ? ` (${unit})` : ''}</span>
          <input
            type="number"
            step="any"
            value={value.value}
            placeholder="No target"
            onChange={(e) => onChange({ ...value, value: e.target.value })}
            className={FIELD_CLASS}
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">On target when</span>
          <select value={value.better} onChange={(e) => onChange({ ...value, better: e.target.value as Target['better'] })} className={FIELD_CLASS}>
            <option value="higher">At or above it</option>
            <option value="lower">At or below it</option>
          </select>
        </label>
      </div>
      {hint && <p className="text-xs text-neutral-500">{hint}</p>}
    </div>
  );
}
