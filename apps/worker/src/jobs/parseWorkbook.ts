// Reads every chosen tab of a workbook (F4), then works out what each holds and
// how they link, which needs all of them. A tab that cannot be read fails alone.

import type { Job } from 'bullmq';
import { suggestWorkbookLinks, type WorkbookTab } from '@koora/analytics';
import { HIRING_KINDS, prisma, suggestHiringColumns, suggestTabKinds, type DatasetDraft, type HiringKind, type TabKind, type TabLink } from '@koora/db';
import { readImportColumns } from './parseImport.js';
import { failRun, patchMetadata, TAB_RETRY_DELAYS, withRetries, workbookRuns, type WorkbookJobData } from '../lib/workbookRuns.js';

interface ReadTab {
  id: string;
  title: string;
  as?: 'people' | 'dataset';
  columns: string[];
  rows: Record<string, unknown>[];
  totalRows: number;
  draft: DatasetDraft;
}

const isHiring = (kind: TabKind): kind is HiringKind => (HIRING_KINDS as readonly string[]).includes(kind);

/** Fields of jobs, applications and offers that hold a date or a count, which nothing is matched on. */
const NOT_MATCHED = new Set(['openedAt', 'closedAt', 'appliedAt', 'decidedAt', 'sentAt', 'respondedAt', 'openings', 'status', 'hiringManager', 'job', 'application']);

/** The columns of a tab that can be matched on once it is in Koora. */
function linkable(tab: ReadTab, kind: TabKind): WorkbookTab['columns'] {
  const held = isHiring(kind) ? Object.entries(suggestHiringColumns(kind, tab.columns)) : [];
  const out = new Set(held.filter(([field]) => NOT_MATCHED.has(field) || (kind === 'offers' && field === 'externalId')).map(([, column]) => column));
  return tab.draft.columns.filter((c) => !c.sensitiveCategory && !out.has(c.sourceField));
}

export async function parseWorkbookProcessor(job: Job<WorkbookJobData>, delays = TAB_RETRY_DELAYS): Promise<void> {
  const { workbookId, organisationId } = job.data;
  // A job started again reads only what has not failed or been checked already.
  const runs = (await workbookRuns(job.data)).filter((r) => !r.metadata.started && (r.status === 'QUEUED' || r.status === 'PROCESSING'));

  const read: ReadTab[] = [];
  for (const run of runs) {
    try {
      const tab = await withRetries(() => readImportColumns({ importRunId: run.id, organisationId }, { workbook: true }), delays);
      read.push({ ...tab, id: run.id, title: run.metadata.fileName ?? '', as: run.metadata.as });
    } catch (err) {
      console.error(`[parseWorkbook] ${workbookId}/${run.id} could not be read:`, err instanceof Error ? err.message : err);
      await failRun(run.id, err);
    }
  }

  const kinds = suggestTabKinds(read);
  const links = new Map<string, TabLink[]>();
  const found = suggestWorkbookLinks(
    read.map((t) => ({ id: t.id, dataset: kinds.get(t.id) === 'dataset', columns: linkable(t, kinds.get(t.id)!), rows: t.rows })),
  );
  for (const { from, to, matchPercent } of found) {
    links.set(from.tab, [...(links.get(from.tab) ?? []), { column: from.column, toRun: to.tab, toColumn: to.column, matchPercent }]);
  }
  for (const tab of read) {
    await patchMetadata(tab.id, { suggestedKind: kinds.get(tab.id), tabLinks: links.get(tab.id) ?? [] });
    await prisma.importRun.update({ where: { id: tab.id }, data: { status: 'MAPPED_PENDING', rowsTotal: tab.totalRows } });
  }
  console.log(`[parseWorkbook] ${workbookId}: ${read.length}/${runs.length} tabs read, ${found.length} links suggested`);
}
