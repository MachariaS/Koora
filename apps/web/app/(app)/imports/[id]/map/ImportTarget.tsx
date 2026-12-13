'use client';

import { useState, type ReactNode } from 'react';

/** Chooses between importing people records and a custom dataset (F3.2). */
export function ImportTarget({
  suggested,
  people,
  dataset,
}: {
  suggested: 'people' | 'dataset';
  people: ReactNode;
  dataset: ReactNode;
}) {
  const [target, setTarget] = useState(suggested);
  const option = (value: 'people' | 'dataset', title: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={target === value}
      onClick={() => setTarget(value)}
      className={`flex-1 rounded-xl border px-4 py-3 text-left text-sm transition ${
        target === value ? 'border-teal-500 bg-teal-50 ring-1 ring-teal-500' : 'border-slate-200 bg-white hover:bg-slate-50'
      }`}
    >
      <span className="block font-semibold text-slate-800">{title}</span>
      <span className="block text-xs text-slate-500">{hint}</span>
    </button>
  );
  return (
    <div className="space-y-6">
      <div role="radiogroup" aria-label="What does this file hold?" className="flex flex-col gap-3 sm:flex-row">
        {option('people', 'People records', 'Employees or pipeline candidates, one row per person.')}
        {option('dataset', 'A dataset', 'Anything else: visits, sales, tickets. Charted over time.')}
      </div>
      {target === 'people' ? people : dataset}
    </div>
  );
}
