import type { Job, JobsOptions } from 'bullmq';
import { prisma } from '@koora/db';
import { nextSyncTime, SYNCABLE_KINDS, type SyncFrequency } from '@koora/connectors';
import type { ConnectorSyncJobData } from './connectorSync.js';

/** Same retry policy as a sync started from the web app. */
export const SCHEDULED_SYNC_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
};

export interface SyncQueue {
  add(name: 'connector-sync', data: ConnectorSyncJobData, opts?: JobsOptions): Promise<unknown>;
}

export interface ScheduledSyncsResult {
  queued: string[];
}

/**
 * Hourly (F2.7): queues a connector sync for every source whose next sync
 * time has passed, and moves that time on first, so a slow or failed sync is
 * not queued twice. Sources that were missed while the worker was down run
 * at the next tick.
 */
export async function scheduledSyncsProcessor(_job: Job | null, queue: SyncQueue, now = new Date()): Promise<ScheduledSyncsResult> {
  const due = await prisma.dataSource.findMany({
    where: {
      syncFrequency: { not: 'MANUAL' },
      nextSyncAt: { lte: now },
      kind: { in: [...SYNCABLE_KINDS] },
      status: { not: 'DISCONNECTED' },
    },
    select: { id: true, nextSyncAt: true, syncFrequency: true, syncDayOfWeek: true, syncHour: true },
  });

  const queued: string[] = [];
  for (const source of due) {
    const next = nextSyncTime(
      { frequency: source.syncFrequency as SyncFrequency, dayOfWeek: source.syncDayOfWeek, hour: source.syncHour },
      now,
    );
    // Claim the run: only the tick that moves nextSyncAt on queues it.
    const claimed = await prisma.dataSource.updateMany({
      where: { id: source.id, nextSyncAt: source.nextSyncAt },
      data: { nextSyncAt: next },
    });
    if (claimed.count === 0) continue;
    await queue.add('connector-sync', { dataSourceId: source.id, scheduled: true }, {
      ...SCHEDULED_SYNC_JOB_OPTIONS,
      jobId: `scheduled-sync-${source.id}-${source.nextSyncAt!.getTime()}`,
    });
    queued.push(source.id);
  }
  if (queued.length) console.log(`[scheduled-syncs] queued ${queued.length} sync(s)`);
  return { queued };
}
