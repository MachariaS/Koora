import type { Job } from 'bullmq';
import { prisma } from '@talent-analytics/db';
import { resolveConnector } from '../lib/resolveConnector.js';

export interface ConnectorSyncJobData {
  dataSourceId: string;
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

    await prisma.dataSource.update({
      where: { id: dataSourceId },
      data: {
        status: hasCriticalError ? 'ERROR' : 'ACTIVE',
        lastSyncedAt: new Date(),
      },
    });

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

    await prisma.dataSource.update({
      where: { id: dataSourceId },
      data: { status: 'ERROR' },
    });

    throw err;
  }
}
