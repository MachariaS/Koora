// The review of a whole workbook (F4): what each chosen tab holds, what still
// needs a decision, and the import of all of them in order.

import { NextResponse } from 'next/server';
import {
  missingHiringFields,
  prisma,
  TAB_NEEDS,
  inImportOrder,
  tabDatasetChoice,
  tabHiringTarget,
  tabKindOf,
  type HiringKind,
  type TabKind,
  type TabMetadata,
  type TabPlan,
} from '@koora/db';
import { checkDatasetChoice, createDatasetTarget, SOURCE_NAMES } from './datasetImport';
import { currentChoices, saveMappingChoices } from './mappings';

const inWorkbook = (organisationId: string, workbookId: string) => ({
  dataSource: { organisationId },
  metadata: { path: ['workbook'], equals: workbookId },
});

export const countWorkbookTabs = (organisationId: string, workbookId: string) => prisma.importRun.count({ where: inWorkbook(organisationId, workbookId) });

const json = (value: unknown) => JSON.parse(JSON.stringify(value));

/** Every tab of a workbook of this organisation, in import order; empty when there is no such workbook. */
export async function loadWorkbook(organisationId: string, workbookId: string) {
  const runs = await prisma.importRun.findMany({
    where: inWorkbook(organisationId, workbookId),
    select: {
      id: true,
      status: true,
      rowsTotal: true,
      rowsProcessed: true,
      rowsFailed: true,
      errorLog: true,
      metadata: true,
      dataSourceId: true,
      dataSource: {
        select: { name: true, kind: true, fieldMappings: { select: { sourceField: true, canonicalField: true, sensitiveCategory: true } } },
      },
    },
  });
  return inImportOrder(runs.map((r) => ({ ...r, metadata: (r.metadata ?? {}) as TabMetadata })));
}

export type WorkbookRun = Awaited<ReturnType<typeof loadWorkbook>>[number];

export type TabState = 'reading' | 'unread' | 'ready' | 'skipped' | 'waiting' | 'importing' | 'done' | 'failed';

export interface WorkbookTabView {
  importRunId: string;
  title: string;
  as: TabKind;
  state: TabState;
  rows: number | null;
  rowsImported: number | null;
  rowsFailed: number;
  /** The dataset its rows are in, once imported as other data. */
  datasetId: string | null;
  /** What has to be settled before it can be imported. */
  decision: string | null;
  /** Worth knowing, but nothing to settle. */
  notes: string[];
  error: string | null;
  links: { column: string; toRun: string; toTitle: string; toColumn: string; matchPercent: number; on: boolean }[];
}

const KIND_WORDS: Record<HiringKind, string> = { jobs: 'jobs', applications: 'applications', offers: 'offers' };

function stateOf(run: WorkbookRun): TabState {
  const { started, plan, hiringTarget, datasetTarget } = run.metadata;
  const importing = started || Boolean(hiringTarget || datasetTarget);
  switch (run.status) {
    case 'COMPLETE':
      return 'done';
    case 'FAILED':
      return importing ? 'failed' : 'unread';
    case 'MAPPED_PENDING':
      return plan?.skip ? 'skipped' : 'ready';
    case 'PROCESSING':
      return importing ? 'importing' : 'reading';
    default:
      return importing ? 'waiting' : 'reading';
  }
}

/** The first reason in an import's log: one line for a job that stopped, one per row for rows that failed. */
function firstError(log: unknown): string | null {
  const first: unknown = Array.isArray(log) ? log[0] : null;
  if (typeof first === 'string') return first;
  const row = first as { row?: number; error?: string } | null;
  return row?.error ? (row.row ? `Row ${row.row}: ${row.error}` : row.error) : null;
}

/** What is already in Koora for tabs to point at, and the dataset names taken. */
export interface InKoora {
  jobs: boolean;
  applications: boolean;
  datasets: string[];
}

export async function inKoora(organisationId: string): Promise<InKoora> {
  const [job, application, datasets] = await Promise.all([
    prisma.pipelineRole.findFirst({ where: { organisationId }, select: { id: true } }),
    prisma.application.findFirst({ where: { pipelineRole: { organisationId } }, select: { id: true } }),
    prisma.dataset.findMany({ where: { organisationId }, select: { name: true } }),
  ]);
  return { jobs: Boolean(job), applications: Boolean(application), datasets: datasets.map((d) => d.name.toLowerCase()) };
}

function decisionFor(run: WorkbookRun, runs: WorkbookRun[], held: InKoora): string | null {
  const meta = run.metadata;
  const as = tabKindOf(meta);
  if (as === 'people') {
    return run.dataSource.fieldMappings.some((m) => m.canonicalField === 'fullName' && !m.sensitiveCategory)
      ? null
      : 'Choose the column that holds each person’s full name.';
  }
  if (as === 'dataset') {
    const choice = tabDatasetChoice(meta);
    if (!choice) return 'Koora could not suggest a setup for this tab. Set it up by hand.';
    const checked = checkDatasetChoice(meta, choice);
    return 'error' in checked ? checked.error : null;
  }
  const missing = missingHiringFields(tabHiringTarget(meta, as), meta.columns ?? []);
  if (missing.length) return `Choose the column for ${missing.map((f) => f.label).join(', ')}.`;
  const need = TAB_NEEDS[as] as 'jobs' | 'applications' | undefined;
  if (need && !held[need] && !runs.some((r) => tabKindOf(r.metadata) === need && !['skipped', 'unread'].includes(stateOf(r)))) {
    return `There are no ${KIND_WORDS[need]} in Koora or in this workbook, and every row here needs one. Mark the tab that holds them, or leave this one out.`;
  }
  return null;
}

function notesFor(run: WorkbookRun, runs: WorkbookRun[], held: InKoora): string[] {
  const meta = run.metadata;
  const as = tabKindOf(meta);
  const notes: string[] = [];
  const blocked = (meta.datasetDraft?.columns ?? []).filter((c) => c.sensitiveCategory).map((c) => c.sourceField);
  if (blocked.length) notes.push(`Not imported, because Koora does not hold this kind of data: ${blocked.join(', ')}.`);
  if (as === 'people' && runs.some((r) => r.id !== run.id && tabKindOf(r.metadata) === 'people' && stateOf(r) !== 'skipped')) {
    notes.push('More than one tab holds people. Someone listed on two of them is counted twice.');
  }
  if (as === 'dataset') {
    const choice = tabDatasetChoice(meta);
    const repeated = meta.datasetDraft?.rowCleanup?.duplicates?.count ?? 0;
    if (repeated && !choice?.rowCleanup?.duplicates) {
      notes.push(`${repeated.toLocaleString('en-GB')} ${repeated === 1 ? 'row repeats' : 'rows repeat'} another exactly. They are imported as they are.`);
    }
    if (!meta.retryDatasetId && choice && !choice.datasetId && held.datasets.includes(choice.name.toLowerCase())) {
      notes.push(`You already have a dataset called ${choice.name}. This makes another; use Change setup to add to the first instead.`);
    }
  }
  return notes;
}

/** What the review shows. Never a value from a row. */
export function describeWorkbook(runs: WorkbookRun[], held: InKoora): WorkbookTabView[] {
  const byId = new Map(runs.map((r) => [r.id, r]));
  return runs.map((run) => {
    const state = stateOf(run);
    const title = run.metadata.fileName ?? run.dataSource.name;
    const links = (run.metadata.tabLinks ?? []).flatMap((l) => {
      const other = byId.get(l.toRun);
      // Koora links jobs, applications and offers itself.
      const needed = other && [run, other].some((r) => tabKindOf(r.metadata) === 'dataset') && ![run, other].some((r) => stateOf(r) === 'skipped');
      return needed
        ? [{ column: l.column, toRun: l.toRun, toTitle: other.metadata.fileName ?? other.dataSource.name, toColumn: l.toColumn, matchPercent: l.matchPercent, on: !l.off }]
        : [];
    });
    return {
      importRunId: run.id,
      title,
      as: tabKindOf(run.metadata),
      state,
      rows: run.rowsTotal ?? run.metadata.totalRows ?? null,
      rowsImported: state === 'done' ? run.rowsProcessed : null,
      rowsFailed: state === 'done' ? (run.rowsFailed ?? 0) : 0,
      datasetId: (state === 'done' && run.metadata.datasetTarget?.datasetId) || null,
      decision: state === 'ready' ? decisionFor(run, runs, held) : null,
      notes: state === 'ready' ? notesFor(run, runs, held) : (run.metadata.linkProblems ?? []),
      error: state === 'failed' || state === 'unread' || (state === 'done' && run.rowsFailed) ? firstError(run.errorLog) : null,
      links,
    };
  });
}

/** Saves how one tab is to be imported, for later. Only while it waits to be imported. */
export async function savePlan(run: { id: string; metadata: unknown }, plan: TabPlan): Promise<NextResponse> {
  const meta = (run.metadata ?? {}) as TabMetadata;
  if (!meta.workbook) return NextResponse.json({ error: 'Only a tab of a workbook can be set up for later.' }, { status: 422 });
  const { count } = await prisma.importRun.updateMany({
    where: { id: run.id, status: 'MAPPED_PENDING' },
    data: { metadata: json({ ...meta, plan }) },
  });
  if (count === 0) return NextResponse.json({ error: 'This import has already started.' }, { status: 409 });
  return NextResponse.json({ ok: true, workbook: meta.workbook });
}

/** Turns a suggested link between two tabs on or off. */
export async function setTabLink(run: WorkbookRun, link: { column: string; toRun: string }, on: boolean): Promise<boolean> {
  const links = run.metadata.tabLinks ?? [];
  if (!links.some((l) => l.column === link.column && l.toRun === link.toRun)) return false;
  const tabLinks = links.map((l) => (l.column === link.column && l.toRun === link.toRun ? { ...l, off: !on } : l));
  await prisma.importRun.update({ where: { id: run.id }, data: { metadata: json({ ...run.metadata, tabLinks }) } });
  return true;
}

/** The tabs Import all would bring in, or Import again. */
export function tabsToImport(runs: WorkbookRun[], again: boolean): WorkbookRun[] {
  return runs.filter((r) => {
    const state = stateOf(r);
    return state === 'ready' || state === 'failed' || (again && state === 'done');
  });
}

/**
 * Settles what one tab becomes and marks it as waiting. The dataset is made in
 * the same transaction that claims the tab, so two clicks never make two.
 * False when someone else has just started it.
 */
export async function claimTab(run: WorkbookRun, { organisationId, userId }: { organisationId: string; userId: string }): Promise<boolean> {
  const { linkProblems: _problems, ...meta } = run.metadata;
  const as = tabKindOf(meta);
  const repeat = Boolean(meta.hiringTarget || meta.datasetTarget || meta.started);
  if (as === 'people' && !repeat) await saveMappingChoices(run.dataSourceId, await currentChoices(run.dataSourceId));

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.importRun.updateMany({
      where: { id: run.id, status: run.status },
      data: { status: 'QUEUED', startedAt: new Date(), completedAt: null, rowsProcessed: null, rowsFailed: null, errorLog: [] },
    });
    if (count === 0) return false;

    const next: TabMetadata = { ...meta, started: true };
    let name: string | null = null;
    if (!repeat && as === 'dataset') {
      const choice = tabDatasetChoice(meta)!;
      // The dataset an earlier, failed try made is used again rather than made twice.
      const retry = meta.retryDatasetId && (await tx.dataset.findFirst({ where: { id: meta.retryDatasetId, organisationId }, select: { id: true } }));
      const body = retry && !choice.datasetId ? { ...choice, datasetId: retry.id } : choice;
      const checked = checkDatasetChoice(meta, body);
      if ('error' in checked) throw new Error(checked.error);
      const made = await createDatasetTarget(tx, { organisationId, userId, body, checked });
      if (!made) throw new Error('The dataset to add to no longer exists.');
      next.datasetTarget = made.target;
      name = made.dataset.name;
    } else if (!repeat && as !== 'people') {
      next.hiringTarget = tabHiringTarget(meta, as as HiringKind);
      name = { jobs: 'Jobs', applications: 'Applications', offers: 'Offers' }[as as HiringKind];
    } else if (run.status === 'COMPLETE' && next.datasetTarget?.links) {
      // Links were made the first time. One removed since must stay removed.
      next.datasetTarget = { ...next.datasetTarget, links: undefined };
    }
    await tx.importRun.update({ where: { id: run.id }, data: { metadata: json(next) } });
    if (name) await tx.dataSource.update({ where: { id: run.dataSourceId }, data: { name: `${name} (${SOURCE_NAMES[run.dataSource.kind] ?? 'upload'})` } });
    return true;
  });
}
