'use client';

import { useState, type ReactNode } from 'react';

export type ImportTargetKind = 'people' | 'dataset' | 'jobs' | 'applications' | 'offers';

const OPTIONS: { value: ImportTargetKind; title: string; hint: string }[] = [
  { value: 'people', title: 'People records', hint: 'Employees, one row per person.' },
  { value: 'jobs', title: 'Jobs', hint: 'Open and filled roles, one row per job.' },
  { value: 'applications', title: 'Applications', hint: 'Candidates applying to jobs, one row per application.' },
  { value: 'offers', title: 'Offers', hint: 'Offers made to candidates, one row per offer.' },
  { value: 'dataset', title: 'A dataset', hint: 'Anything else: visits, sales, tickets. Charted over time.' },
];

/** Chooses what a file holds: people, hiring records (K3) or a custom dataset (F3.2). */
export function ImportTarget({ suggested, forms }: { suggested: ImportTargetKind; forms: Record<ImportTargetKind, ReactNode> }) {
  const [target, setTarget] = useState(suggested);
  return (
    <div className="space-y-6">
      <div role="radiogroup" aria-label="What does this file hold?" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={target === o.value}
            onClick={() => setTarget(o.value)}
            className={`rounded-xl border px-4 py-3 text-left text-sm transition ${
              target === o.value ? 'border-teal-500 bg-teal-500/10 ring-1 ring-teal-500' : 'border-neutral-700 bg-neutral-900 hover:bg-neutral-800/50'
            }`}
          >
            <span className="block font-semibold text-white">{o.title}</span>
            <span className="block text-xs text-neutral-400">{o.hint}</span>
          </button>
        ))}
      </div>
      {forms[target]}
    </div>
  );
}
