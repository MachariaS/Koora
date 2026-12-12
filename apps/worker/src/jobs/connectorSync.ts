import type { Job } from 'bullmq';
import { prisma, recordActivation } from '@koora/db';
import { resolveConnector } from '../lib/resolveConnector.js';
import { recordSyncFailure, recordSyncSuccess } from '../lib/syncAlerts.js';

export interface ConnectorSyncJobData {
  dataSourceId: string;
  /** Set when the hourly scheduler queued the sync (F2.7). */
  scheduled?: boolean;
}

/** Whether a throw now is final: no retry left. */
function isFinalAttempt(job: Job): boolean {
  return (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);
}

export async function connectorSyncProcessor(
  job: Job<ConnectorSyncJobData>,
): Promise<void> {
  const { dataSourceId } = job.data;

  const dataSource = await prisma.dataSource.findUnique({
    where: { id: dataSourceId },
  });
  if (!dataSource) throw new Error(`DataSource ${dataSourceId} not found`);

  const connector = resolveConnector(dataSource.kind);

  // Create an ImportRun to track this sync
  const importRun = await prisma.importRun.create({
    data: {
      dataSourceId,
      status: 'PROCESSING',
      startedAt: new Date(),
    },
  });

  // Mark DataSource as syncing
  await prisma.dataSource.update({
    where: { id: dataSourceId },
    data: { status: 'PENDING' },
  });

  try {
    const result = await connector.sync(dataSource, prisma);

    const hasCriticalError =
      result.errors.length > 0 &&
      result.rowsSynced === 0 &&
      result.errors[0]?.includes('No confirmed column mappings');

    await prisma.importRun.update({
      where: { id: importRun.id },
      data: {
        status: hasCriticalError ? 'FAILED' : 'COMPLETE',
        rowsTotal: result.rowsSynced + result.rowsFailed,
        rowsProcessed: result.rowsSynced,
        rowsFailed: result.rowsFailed,
        completedAt: new Date(),
        ...(result.errors.length > 0 && { errorLog: result.errors }),
      },
    });

    if (!hasCriticalError && result.rowsSynced > 0) {
      await recordActivation(prisma, dataSource.organisationId, 'IMPORT_COMPLETED');
    }

    if (hasCriticalError) {
      await recordSyncFailure(dataSourceId, result.errors[0]!);
    } else {
      await prisma.dataSource.update({
        where: { id: dataSourceId },
        data: { status: 'ACTIVE', lastSyncedAt: new Date() },
      });
      await recordSyncSuccess(dataSourceId);
    }

    console.log(
      `[connectorSync] ${dataSource.kind}/${dataSourceId}: ` +
      `${result.rowsSynced} synced, ${result.rowsFailed} failed`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    await prisma.importRun.update({
      where: { id: importRun.id },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        errorLog: [message],
      },
    });

    if (isFinalAttempt(job)) {
      await recordSyncFailure(dataSourceId, message);
    } else {
      // A retry follows; alert only if that one fails too.
      await prisma.dataSource.update({
        where: { id: dataSourceId },
        data: { status: 'ERROR', lastSyncAttemptAt: new Date(), lastSyncError: message.slice(0, 1000) },
      });
    }

    throw err;
  }
}
