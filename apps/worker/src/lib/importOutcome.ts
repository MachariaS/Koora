import { prisma } from '@koora/db';

/**
 * Sets a source's status after an import (K10). When every row failed it is in
 * error, with the reason, and keeps the time of its last good sync, so its
 * data is not passed off as fresh. When any row went in it is active; the
 * import run keeps the count of rows that failed.
 */
export async function recordImportOutcome(
  dataSourceId: string,
  outcome: { rowsTotal: number; rowsImported: number; firstError?: string },
  at = new Date(),
): Promise<void> {
  const { rowsTotal, rowsImported, firstError } = outcome;
  if (rowsTotal > 0 && rowsImported === 0) {
    const none = `None of the ${rowsTotal} row${rowsTotal === 1 ? '' : 's'} could be imported.`;
    await markImportFailed(dataSourceId, firstError ? `${none} ${firstError}` : none, at);
    return;
  }
  await prisma.dataSource.update({
    where: { id: dataSourceId },
    data: { status: 'ACTIVE', lastSyncedAt: at, lastSyncAttemptAt: at, lastSyncError: null, syncFailureCount: 0 },
  });
}

/** An import that brought in nothing: the source is in error and keeps its last good sync time. */
export async function markImportFailed(dataSourceId: string, reason: string, at = new Date()): Promise<void> {
  await prisma.dataSource.update({
    where: { id: dataSourceId },
    data: { status: 'ERROR', lastSyncAttemptAt: at, lastSyncError: reason.slice(0, 1000), syncFailureCount: { increment: 1 } },
  });
}
