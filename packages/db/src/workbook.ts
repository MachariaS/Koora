// Setting up a whole workbook in one go (F4). Every chosen tab of a spreadsheet,
// or table of an Airtable base, keeps its own data source and import run; the
// runs of one workbook share `metadata.workbook`. Nothing here reads the
// database, so the browser can use it too.

import { HIRING_KINDS, suggestHiringColumns, suggestHiringKind, type HiringKind, type HiringTarget } from './hiring';
import type { DatasetDraft, DatasetTarget } from './datasets';
import type { ColumnCleanup, RowCleanup } from './cleanup';

/** What a tab holds, in the order tabs are imported: each kind may point at the ones before it. */
export const TAB_KINDS = ['people', ...HIRING_KINDS, 'dataset'] as const;
export type TabKind = (typeof TAB_KINDS)[number];

/** The kind a tab cannot be imported without, because every row of it points there. */
export const TAB_NEEDS: Partial<Record<TabKind, HiringKind>> = { applications: 'jobs', offers: 'applications' };

/** A dataset as the person set it up, in the shape the dataset import takes. */
export interface DatasetChoice {
  datasetId?: string;
  name: string;
  description?: string | null;
  timeColumn: string | null;
  grain: 'day' | 'week' | 'month' | 'quarter' | 'year';
  columns: Array<{
    sourceField: string;
    label: string;
    type: 'string' | 'number' | 'date' | 'enum';
    include: boolean;
    dimension?: 'department' | 'location' | 'month' | 'employee' | 'manager' | null;
    cleanup?: ColumnCleanup;
  }>;
  rowCleanup?: RowCleanup;
  links?: Array<{ sourceField: string; fieldKey: string }>;
}

/** What the person decided for a tab. Anything not decided follows Koora's suggestion. */
export interface TabPlan {
  as?: TabKind;
  /** Left out of the import. */
  skip?: boolean;
  /** Jobs, applications or offers: field → column. */
  columns?: Record<string, string>;
  dataset?: DatasetChoice;
}

/** A link between two tabs, kept on the tab whose records each find at most one on the other. */
export interface TabLink {
  column: string;
  toRun: string;
  toColumn: string;
  matchPercent: number;
  /** The person does not want it. */
  off?: boolean;
  /** Made once; a link removed later is not made again. */
  made?: boolean;
}

/** What an import run of a workbook keeps in its metadata. */
export interface TabMetadata {
  workbook?: string;
  /** The position of the tab among the ones chosen. */
  position?: number;
  fileName?: string;
  /** What the person said it holds when choosing the tabs. */
  as?: 'people' | 'dataset';
  columns?: string[];
  totalRows?: number;
  suggestedKind?: TabKind;
  datasetDraft?: DatasetDraft;
  retryDatasetId?: string;
  plan?: TabPlan;
  /** Set when its import is asked for. Until then, its columns are still being read or checked. */
  started?: boolean;
  datasetTarget?: DatasetTarget;
  hiringTarget?: HiringTarget;
  tabLinks?: TabLink[];
  linkProblems?: string[];
}

/** What a tab will be imported as. */
export function tabKindOf(meta: TabMetadata): TabKind {
  if (meta.hiringTarget) return meta.hiringTarget.kind;
  if (meta.datasetTarget) return 'dataset';
  return meta.plan?.as ?? meta.suggestedKind ?? (meta.as === 'people' ? 'people' : 'dataset');
}

/** The column of each field for a tab of jobs, applications or offers. */
export function tabHiringTarget(meta: TabMetadata, kind: HiringKind): HiringTarget {
  const saved = meta.plan?.as === kind ? meta.plan.columns : undefined;
  return { kind, columns: saved ?? suggestHiringColumns(kind, meta.columns ?? []) };
}

/** The dataset a tab becomes: what the person set up, or the suggestion as it stands. */
export function tabDatasetChoice(meta: TabMetadata): DatasetChoice | null {
  if (meta.plan?.dataset) return meta.plan.dataset;
  const draft = meta.datasetDraft;
  if (!draft) return null;
  return {
    name: draft.name,
    description: draft.description,
    timeColumn: draft.timeColumn,
    grain: draft.grain,
    columns: draft.columns
      .filter((c) => !c.sensitiveCategory)
      .map((c) => ({
        sourceField: c.sourceField,
        label: c.label,
        type: c.type as DatasetChoice['columns'][number]['type'],
        include: true,
        dimension: (c.dimension ?? null) as DatasetChoice['columns'][number]['dimension'],
        cleanup: { blanks: !!c.cleanup?.blanks, numbers: !!c.cleanup?.numbers, merge: !!c.cleanup?.merge },
      })),
    // Repeated rows may be real, so they are kept unless the person says otherwise.
    rowCleanup: { totals: !!draft.rowCleanup?.totals },
    links: (draft.links ?? []).map(({ sourceField, fieldKey }) => ({ sourceField, fieldKey })),
  };
}

/** Tabs in the order they are imported: people, jobs, applications, offers, then everything else. */
export function inImportOrder<T extends { metadata: unknown }>(runs: T[]): T[] {
  const rank = (r: T) => TAB_KINDS.indexOf(tabKindOf(r.metadata as TabMetadata));
  const place = (r: T) => (r.metadata as TabMetadata).position ?? 0;
  return [...runs].sort((a, b) => rank(a) - rank(b) || place(a) - place(b));
}

/**
 * What each tab of a workbook most likely holds, judged together. A history of
 * stages or a list of interviews carries application and job IDs as well, so a
 * tab is only jobs, applications or offers when its own ID never repeats, and
 * of two that fit, the one named after them is taken.
 */
export function suggestTabKinds(tabs: Array<{ id: string; title: string; as?: 'people' | 'dataset'; columns: string[]; rows: Record<string, unknown>[] }>): Map<string, TabKind> {
  const out = new Map<string, TabKind>(tabs.map((t) => [t.id, t.as === 'people' ? 'people' : 'dataset']));
  const fits = new Map<HiringKind, typeof tabs>();
  for (const tab of tabs) {
    if (tab.as === 'people') continue;
    const kind = suggestHiringKind(tab.columns);
    const id = kind && suggestHiringColumns(kind, tab.columns).externalId;
    if (!kind || !id) continue;
    const ids = tab.rows.map((r) => String(r[id] ?? '').trim()).filter(Boolean);
    if (new Set(ids).size !== ids.length) continue;
    fits.set(kind, [...(fits.get(kind) ?? []), tab]);
  }
  for (const [kind, found] of fits) {
    const named = found.filter((t) => t.title.toLowerCase().includes(kind.slice(0, -1)));
    const pick = named[0] ?? found[0]!;
    out.set(pick.id, kind);
  }
  return out;
}
