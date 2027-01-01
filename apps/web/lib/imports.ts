import { extname } from 'path';
import { prisma, recordActivation } from '@koora/db';
import { addImportJob, QUEUE_DOWN_MESSAGE } from '@/lib/queues';

/**
 * Starts the import of a stored file: one data source per file (different
 * files have different columns), an import run, and the parse job that
 * detects its columns. Used by both upload paths (F3.8).
 */
export async function startFileImport(input: {
  organisationId: string;
  fileName: string;
  fileSize: number;
  fileKey: string;
}): Promise<{ importRunId: string }> {
  const { organisationId, fileName, fileSize, fileKey } = input;
  const dataSource = await prisma.dataSource.create({
    data: { organisationId, name: fileName, kind: 'CSV', status: 'PENDING' },
  });
  await recordActivation(prisma, organisationId, 'SOURCE_CONNECTED');

  const importRun = await prisma.importRun.create({
    data: {
      dataSourceId: dataSource.id,
      status: 'QUEUED',
      startedAt: new Date(),
      metadata: { fileName, fileSize, fileKey, ext: extname(fileName).toLowerCase().slice(1) },
    },
  });

  try {
    await addImportJob('parse-import', { importRunId: importRun.id, fileKey, organisationId });
  } catch (err) {
    await prisma.importRun.update({
      where: { id: importRun.id },
      data: { status: 'FAILED', completedAt: new Date(), errorLog: [QUEUE_DOWN_MESSAGE] },
    });
    throw err;
  }
  return { importRunId: importRun.id };
}

/** How long an upload's file is kept after its last import (F3.9); the worker's file-retention job deletes it after. */
export const FILE_RETENTION_DAYS = 30;

/** Whether an import run's file was deleted by the retention job (F3.9). */
export function fileDeleted(metadata: unknown): boolean {
  return Boolean((metadata as Record<string, unknown> | null)?.fileDeletedAt);
}

export const FILE_DELETED_MESSAGE =
  `This upload’s file was deleted ${FILE_RETENTION_DAYS} days after it was last imported. Upload the file again instead.`;

interface RestartableRun {
  status: string;
  dataSourceId: string;
  metadata: unknown;
}

export const CANNOT_RESTART_MESSAGE = 'This import cannot be started again. Use Sync now on the Data sources page, or upload the file again.';

/**
 * Why a failed import cannot go back to its first step, or null when it can.
 * Only a run that mapped its own columns has that step: an upload whose file is
 * still kept, or a tab or table chosen as other data. A source that has imported
 * since has a working mapping, which starting again would throw away.
 */
export async function restartProblem(run: RestartableRun): Promise<string | null> {
  if (run.status !== 'FAILED') return 'Only a failed import can be started again.';
  if (fileDeleted(run.metadata)) return FILE_DELETED_MESSAGE;
  const meta = (run.metadata ?? {}) as { fileKey?: string; sheet?: boolean };
  if (!meta.fileKey && !meta.sheet) return CANNOT_RESTART_MESSAGE;
  const imported = await prisma.importRun.count({ where: { dataSourceId: run.dataSourceId, status: 'COMPLETE' } });
  return imported > 0 ? CANNOT_RESTART_MESSAGE : null;
}

/**
 * Sends a failed import back to its first step: its columns are read again and
 * every earlier choice is dropped, so it can be mapped afresh. Call
 * restartProblem first. False when someone else has just started it again.
 */
export async function restartImport(run: RestartableRun & { id: string }, organisationId: string): Promise<boolean> {
  const { datasetTarget, hiringTarget: _hiring, datasetDraft: _draft, suggestedTarget: _target, cleanup: _cleanup, linkProblems: _links, plan: _plan, started: _started, ...kept } =
    (run.metadata ?? {}) as Record<string, unknown>;
  // The dataset made by the failed try is empty but still there: offer it again rather than make a second one.
  const retryDatasetId = (datasetTarget as { datasetId?: string } | undefined)?.datasetId ?? kept.retryDatasetId;
  const metadata = JSON.parse(JSON.stringify({ ...kept, ...(retryDatasetId ? { retryDatasetId } : {}) }));

  const claimed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.importRun.updateMany({
      where: { id: run.id, status: 'FAILED' },
      data: {
        status: 'QUEUED',
        rowsTotal: null,
        rowsProcessed: null,
        rowsFailed: null,
        errorLog: [],
        startedAt: new Date(),
        completedAt: null,
        metadata,
      },
    });
    if (count === 0) return false;
    // Confirmed mappings are never suggested again, so they have to go.
    await tx.fieldMapping.deleteMany({ where: { dataSourceId: run.dataSourceId } });
    await tx.dataSource.update({ where: { id: run.dataSourceId }, data: { status: 'PENDING' } });
    return true;
  });
  if (!claimed) return false;

  const fileKey = kept.fileKey as string | undefined;
  try {
    await addImportJob('parse-import', { importRunId: run.id, ...(fileKey ? { fileKey } : {}), organisationId });
  } catch (err) {
    // Nothing will read it, so leave it failed and ready to start again.
    await prisma.importRun.update({
      where: { id: run.id },
      data: { status: 'FAILED', completedAt: new Date(), errorLog: ['The import could not be queued. Start it again.'] },
    });
    throw err;
  }
  return true;
}
