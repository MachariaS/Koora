import { Queue, type Job } from 'bullmq';
import type IORedis from 'ioredis';
import { prisma } from '@koora/db';

export const DEAD_LETTER_QUEUE_NAME = 'imports-dlq';

export function createDeadLetterQueue(connection: IORedis): Queue {
  return new Queue(DEAD_LETTER_QUEUE_NAME, { connection });
}

/**
 * Final-attempt failure handler for import/sync jobs. Records the failure in
 * the dead-letter queue for inspection, and marks the associated ImportRun
 * and/or DataSource as failed so the UI reflects the terminal state — some
 * processors (e.g. parseImport) have no top-level try/catch and would
 * otherwise leave records stuck in PROCESSING forever.
 */
export async function handleJobFailure(
  deadLetterQueue: Queue,
  job: Job | undefined,
  err: Error,
): Promise<void> {
  if (!job) return;

  const maxAttempts = job.opts.attempts ?? 1;
  if (job.attemptsMade < maxAttempts) return;

  const message = err.message;

  await deadLetterQueue.add('failed-import', {
    originalJobName: job.name,
    originalJobId: job.id,
    data: job.data,
    error: message,
    failedAt: new Date().toISOString(),
  });

  const data = job.data as Record<string, unknown>;
  const importRunId = typeof data.importRunId === 'string' ? data.importRunId : undefined;
  let dataSourceId = typeof data.dataSourceId === 'string' ? data.dataSourceId : undefined;

  if (importRunId) {
    const importRun = await prisma.importRun.findUnique({
      where: { id: importRunId },
      select: { dataSourceId: true, status: true },
    });

    if (importRun && importRun.status !== 'FAILED' && importRun.status !== 'COMPLETE') {
      await prisma.importRun.update({
        where: { id: importRunId },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          errorLog: [message],
        },
      });
    }

    dataSourceId = dataSourceId ?? importRun?.dataSourceId;
  }

  // A workbook's job covers many runs: none of them may be left looking busy (F4).
  if (typeof data.workbookId === 'string') {
    await prisma.importRun.updateMany({
      where: { metadata: { path: ['workbook'], equals: data.workbookId }, status: { in: ['QUEUED', 'PROCESSING'] } },
      data: { status: 'FAILED', completedAt: new Date(), errorLog: [message] },
    });
  }

  if (dataSourceId) {
    await prisma.dataSource.update({
      where: { id: dataSourceId },
      data: { status: 'ERROR' },
    });
  }
}
