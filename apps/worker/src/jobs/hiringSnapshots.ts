import type { Job } from 'bullmq';
import { prisma } from '@koora/db';
import { recordHiringState } from '@koora/analytics';

/**
 * Hourly (F7): keeps each organisation's open roles and candidates by stage
 * when they have changed, so the weekly hiring report can say what they were a
 * week earlier. Organisations whose jobs are all gone are still looked at, or
 * their last count would stand for ever. One that fails is left for next time.
 */
export async function hiringSnapshotsProcessor(_job: Job | null, now = new Date(), record = recordHiringState): Promise<{ checked: number; kept: number; failed: number }> {
  const organisations = await prisma.organisation.findMany({
    where: { OR: [{ pipelineRoles: { some: {} } }, { hiringSnapshots: { some: {} } }] },
    select: { id: true },
  });
  let kept = 0;
  let failed = 0;
  for (const { id } of organisations) {
    try {
      if (await record(id, now)) kept += 1;
    } catch (err) {
      failed += 1;
      console.error(`[hiring-snapshots] ${id}: ${(err instanceof Error ? err.message : String(err)).split('\n')[0]}`);
    }
  }
  if (kept || failed) console.log(`[hiring-snapshots] checked ${organisations.length}, kept ${kept}, failed ${failed}`);
  return { checked: organisations.length, kept, failed };
}
