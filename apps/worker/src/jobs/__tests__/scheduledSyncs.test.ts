import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { scheduledSyncsProcessor, type SyncQueue } from '../scheduledSyncs';

const now = new Date('2026-05-13T02:00:30Z'); // a Wednesday

function fakeQueue() {
  const jobs: Array<{ data: { dataSourceId: string }; jobId?: string }> = [];
  const queue: SyncQueue = {
    add: async (_name, data, opts) => {
      jobs.push({ data, jobId: opts?.jobId });
      return {};
    },
  };
  return { queue, jobs };
}

describe.skipIf(!hasTestDatabase)('scheduledSyncs', () => {
  const orgIds: string[] = [];
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const a = await createTestOrg(prisma, 'Schedule A');
    const b = await createTestOrg(prisma, 'Schedule B');
    orgIds.push(a.id, b.id);
    const make = async (key: string, organisationId: string, data: Record<string, unknown>) => {
      ids[key] = (
        await prisma.dataSource.create({
          data: { organisationId, name: key, kind: 'AIRTABLE', status: 'ACTIVE', syncFrequency: 'DAILY', syncHour: 2, ...data },
        })
      ).id;
    };
    await make('due', a.id, { nextSyncAt: new Date('2026-05-13T02:00:00Z') });
    await make('missed', b.id, { nextSyncAt: new Date('2026-05-12T02:00:00Z'), syncFrequency: 'WEEKLY', syncDayOfWeek: 2 });
    await make('later', a.id, { nextSyncAt: new Date('2026-05-13T03:00:00Z') });
    await make('manual', a.id, { syncFrequency: 'MANUAL', nextSyncAt: new Date('2026-05-12T00:00:00Z') });
    await make('disconnected', a.id, { status: 'DISCONNECTED', nextSyncAt: new Date('2026-05-12T00:00:00Z') });
    await make('csv', a.id, { kind: 'CSV', nextSyncAt: new Date('2026-05-12T00:00:00Z') });
  });

  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  it('queues each due source once and moves its next sync on', async () => {
    const { queue, jobs } = fakeQueue();
    const result = await scheduledSyncsProcessor(null, queue, now);
    expect(result.queued.sort()).toEqual([ids.due, ids.missed].sort());
    expect(jobs.every((j) => j.jobId?.startsWith('scheduled-sync-'))).toBe(true);

    const due = await prisma.dataSource.findUniqueOrThrow({ where: { id: ids.due! } });
    expect(due.nextSyncAt?.toISOString()).toBe('2026-05-14T02:00:00.000Z');
    const missed = await prisma.dataSource.findUniqueOrThrow({ where: { id: ids.missed! } });
    expect(missed.nextSyncAt?.toISOString()).toBe('2026-05-19T02:00:00.000Z');

    const again = fakeQueue();
    expect((await scheduledSyncsProcessor(null, again.queue, now)).queued).toEqual([]);
  });
});
