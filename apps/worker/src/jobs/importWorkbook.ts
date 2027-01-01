// Imports the tabs of a workbook in the right order (F4): people, jobs,
// applications, offers, then everything else, and the links between them last.
// One tab that fails does not stop the others, except those that need it.

import type { Job } from 'bullmq';
import { createDatasetLink, DatasetLinkError } from '@koora/analytics';
import { customKeyFor, inImportOrder, isCustomMapping, customKeyOf, prisma, TAB_NEEDS, tabKindOf, type TabLink, type TabMetadata } from '@koora/db';
import { processImportProcessor } from './processImport.js';
import { markImportFailed } from '../lib/importOutcome.js';
import { failRun, patchMetadata, TAB_RETRY_DELAYS, withRetries, workbookRuns, type WorkbookJobData } from '../lib/workbookRuns.js';

type Run = Awaited<ReturnType<typeof workbookRuns>>[number];

const KIND_NAMES = { jobs: 'jobs', applications: 'applications', offers: 'offers' } as const;

/** The tab this one needs that failed and has nothing in Koora from before, or null. */
async function failedNeed(run: Run, runs: Run[], failed: ReadonlySet<string>): Promise<Run | null> {
  const need = TAB_NEEDS[tabKindOf(run.metadata)];
  for (const other of need ? runs : []) {
    if (tabKindOf(other.metadata) !== need || !failed.has(other.id)) continue;
    const where = { dataSourceId: other.dataSourceId };
    const held = need === 'jobs' ? await prisma.pipelineRole.count({ where }) : await prisma.application.count({ where });
    if (held === 0) return other;
  }
  return null;
}

export async function importWorkbookProcessor(job: Job<WorkbookJobData>, delays = TAB_RETRY_DELAYS): Promise<void> {
  const { workbookId } = job.data;
  const runs = inImportOrder((await workbookRuns(job.data)).filter((r) => r.metadata.started));
  // A job started again carries on with the tabs that are not done. Each can be read twice safely.
  const waiting = runs.filter((r) => r.status === 'QUEUED' || r.status === 'PROCESSING');
  const failed = new Set(runs.filter((r) => r.status === 'FAILED').map((r) => r.id));

  for (const run of waiting) {
    const need = await failedNeed(run, runs, failed);
    try {
      if (need) {
        const kind = TAB_NEEDS[tabKindOf(run.metadata)] as keyof typeof KIND_NAMES;
        const reason = `Not imported, because it needs the ${KIND_NAMES[kind]} in "${need.metadata.fileName}", which could not be imported.`;
        await failRun(run.id, new Error(reason));
        await markImportFailed(run.dataSourceId, reason);
      } else {
        await withRetries(() => processImportProcessor({ data: { importRunId: run.id } } as Job<{ importRunId: string }>), delays);
      }
    } catch (err) {
      console.error(`[importWorkbook] ${workbookId}/${run.id} failed:`, err instanceof Error ? err.message : err);
      await failRun(run.id, err);
      await markImportFailed(run.dataSourceId, err instanceof Error ? err.message : String(err));
    }
    const { status } = await prisma.importRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } });
    if (status === 'FAILED') failed.add(run.id);
  }

  await makeTabLinks(job.data);
  console.log(`[importWorkbook] ${workbookId}: ${waiting.filter((r) => !failed.has(r.id)).length}/${waiting.length} tabs imported`);
}

// ── Links ────────────────────────────────────────────────────────────────────

/** Where each field of a hiring import can be matched on. */
const HIRING_KEYS: Record<string, string> = {
  'jobs.externalId': 'pipelineRole.externalId',
  'jobs.title': 'pipelineRole.title',
  'jobs.department': 'pipelineRole.department',
  'applications.externalId': 'application.externalId',
  'applications.candidate': 'application.candidateExternalId',
  'applications.stage': 'application.stage',
  'applications.source': 'application.source',
};
const HIRING_MODEL = { jobs: 'pipelineRole', applications: 'application', offers: 'offer' } as const;

/** The metric field a tab's column became, or null when it was not imported as one. */
async function fieldKeyOf(run: Run, column: string): Promise<string | null> {
  const { datasetTarget, hiringTarget } = run.metadata;
  if (datasetTarget) {
    const key = datasetTarget.columns.find((c) => c.sourceField === column)?.key;
    const dataset = key && (await prisma.dataset.findUnique({ where: { id: datasetTarget.datasetId }, select: { key: true } }));
    return dataset ? `${dataset.key}.attr.${key}` : null;
  }
  if (hiringTarget) {
    const field = Object.entries(hiringTarget.columns).find(([, c]) => c === column)?.[0];
    return field ? (HIRING_KEYS[`${hiringTarget.kind}.${field}`] ?? null) : `${HIRING_MODEL[hiringTarget.kind]}.attr.${customKeyFor(column)}`;
  }
  const mapping = await prisma.fieldMapping.findUnique({
    where: { dataSourceId_sourceField: { dataSourceId: run.dataSourceId, sourceField: column } },
    select: { canonicalField: true },
  });
  if (!mapping?.canonicalField) return null;
  return isCustomMapping(mapping.canonicalField) ? `employee.attr.${customKeyOf(mapping.canonicalField)}` : `employee.${mapping.canonicalField}`;
}

/** Makes the links that were kept, once both tabs are in. One that cannot be made never fails an import. */
async function makeTabLinks(data: WorkbookJobData): Promise<void> {
  if (!data.userId) return;
  const runs = await workbookRuns(data);
  const ready = new Map(runs.filter((r) => r.status === 'COMPLETE').map((r) => [r.id, r]));
  for (const run of ready.values()) {
    const links = run.metadata.tabLinks ?? [];
    const problems: string[] = [];
    const next: TabLink[] = [];
    for (const link of links) {
      const other = ready.get(link.toRun);
      // Waits for the other tab: it may be imported later.
      if (link.off || link.made || !other) {
        next.push(link);
        continue;
      }
      try {
        const [from, to] = [await fieldKeyOf(run, link.column), await fieldKeyOf(other, link.toColumn)];
        if (!from || !to) throw new DatasetLinkError('one of the two columns was not imported.');
        await createDatasetLink(data.organisationId, data.userId, from, to);
      } catch (err) {
        // Already linked is what was asked for.
        if (!(err instanceof DatasetLinkError && err.status === 409 && err.message.includes('already linked'))) {
          if (!(err instanceof DatasetLinkError)) console.error('[importWorkbook] link failed', err instanceof Error ? err.message : err);
          const reason = err instanceof DatasetLinkError ? err.message : 'it could not be made. You can add it in Settings.';
          problems.push(`Link to ${other.metadata.fileName}: ${reason}`);
        }
      }
      next.push({ ...link, made: true });
    }
    if (links.length) {
      const patch: TabMetadata = { tabLinks: next };
      if (problems.length) patch.linkProblems = [...(run.metadata.linkProblems ?? []), ...problems];
      await patchMetadata(run.id, patch);
    }
  }
}
