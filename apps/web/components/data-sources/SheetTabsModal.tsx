'use client';

import { useEffect, useState } from 'react';

interface Tab {
  sheetId: number;
  title: string;
  headers: string[];
  /** The headers look like a list of people. */
  people: boolean;
  /** The source that already reads this tab. */
  usedBy: string | null;
}

type ReadAs = 'people' | 'dataset';

export interface SheetTabsChosen {
  people: string[];
  datasets: { dataSourceId: string; importRunId: string }[];
}

interface Props {
  dataSourceId: string;
  /** "2 of 3", when several spreadsheets were connected together. */
  position?: string;
  onClose: () => void;
  onChosen: (chosen: SheetTabsChosen) => void;
}

/** Picks which tabs of a connected spreadsheet to read, each as people or as other data. */
export function SheetTabsModal({ dataSourceId, position, onClose, onChosen }: Props) {
  const [title, setTitle] = useState<string | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [chosen, setChosen] = useState<Record<number, ReadAs>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch(`/api/data-sources/${dataSourceId}/tabs`);
        const body = (await res.json()) as { title?: string; tabs?: Tab[]; error?: string };
        if (!live) return;
        if (!res.ok || !body.tabs) {
          setError(body.error ?? 'Could not read this spreadsheet.');
          return;
        }
        setTitle(body.title ?? 'Spreadsheet');
        setTabs(body.tabs);
        // A spreadsheet with one tab to read needs no choosing.
        const free = body.tabs.filter((t) => !t.usedBy && t.headers.length > 0);
        if (free.length === 1) setChosen({ [free[0]!.sheetId]: free[0]!.people ? 'people' : 'dataset' });
      } catch {
        if (live) setError('Network error.');
      }
    })();
    return () => {
      live = false;
    };
  }, [dataSourceId]);

  function toggle(tab: Tab) {
    setChosen((c) => {
      const next = { ...c };
      if (tab.sheetId in next) delete next[tab.sheetId];
      else next[tab.sheetId] = tab.people ? 'people' : 'dataset';
      return next;
    });
  }

  const picks = tabs.filter((t) => t.sheetId in chosen);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/data-sources/${dataSourceId}/tabs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tabs: picks.map((t) => ({ sheetId: t.sheetId, as: chosen[t.sheetId] })) }),
      });
      const body = (await res.json()) as Partial<SheetTabsChosen> & { error?: string };
      if (!res.ok) {
        setError(body.error ?? 'Could not connect these tabs.');
        return;
      }
      onChosen({ people: body.people ?? [], datasets: body.datasets ?? [] });
    } catch {
      setError('Network error.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-tabs-title"
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl bg-neutral-900 p-6 shadow-2xl ring-1 ring-neutral-800"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="sheet-tabs-title" className="text-base font-semibold text-white">
          Choose tabs to read
          {position && <span className="ml-2 text-xs font-normal text-neutral-500">Spreadsheet {position}</span>}
        </h2>
        <p className="mt-1 text-sm text-neutral-400">
          {title && <strong className="font-medium text-neutral-200">{title}. </strong>}
          Each tab becomes its own data source. Column headers must be in row 1.
        </p>

        <div className="mt-4 min-h-0 flex-1 space-y-2 overflow-y-auto">
          {!title && !error && <p className="py-6 text-center text-sm text-neutral-500">Reading the tabs…</p>}
          {title && tabs.length === 0 && <p className="text-sm text-neutral-500">This spreadsheet has no tabs with cells.</p>}
          {tabs.map((tab) => {
            const picked = tab.sheetId in chosen;
            const unavailable = tab.usedBy ? `Already connected as ${tab.usedBy}` : tab.headers.length === 0 ? 'No column headers in row 1' : null;
            return (
              <div
                key={tab.sheetId}
                className={`flex flex-wrap items-center gap-3 rounded-xl border p-3 ${picked ? 'border-teal-500/50 bg-teal-500/5' : 'border-neutral-800 bg-neutral-950/50'}`}
              >
                <label className={`flex min-w-0 flex-1 items-start gap-3 ${unavailable ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    checked={picked}
                    disabled={Boolean(unavailable) || saving}
                    onChange={() => toggle(tab)}
                    className="mt-0.5 h-4 w-4 accent-teal-500"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-neutral-200">{tab.title}</span>
                    <span className="block truncate text-xs text-neutral-500">{unavailable ?? tab.headers.join(', ')}</span>
                  </span>
                </label>
                {picked && (
                  <select
                    aria-label={`What ${tab.title} holds`}
                    value={chosen[tab.sheetId]}
                    disabled={saving}
                    onChange={(e) => setChosen((c) => ({ ...c, [tab.sheetId]: e.target.value as ReadAs }))}
                    className="rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-200"
                  >
                    <option value="people">People</option>
                    <option value="dataset">Other data</option>
                  </select>
                )}
              </div>
            );
          })}
        </div>

        {picks.length > 0 && (
          <p className="mt-3 text-xs text-neutral-500">
            People means one row per employee. Choose Other data for anything else, such as visits, targets or costs.
            {picks.filter((t) => chosen[t.sheetId] === 'people').length > 1 &&
              ' Someone listed on two People tabs is counted twice.'}
          </p>
        )}
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button onClick={onClose} className="flex-1 rounded-lg border border-neutral-700 py-2 text-sm text-neutral-400 hover:text-neutral-200">
            Not now
          </button>
          <button
            onClick={save}
            disabled={picks.length === 0 || saving}
            className="flex-1 rounded-lg bg-teal-600 py-2 text-sm font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
          >
            {saving ? 'Connecting…' : picks.length > 1 ? `Read ${picks.length} tabs` : 'Read tab'}
          </button>
        </div>
      </div>
    </div>
  );
}
