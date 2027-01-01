import { prisma, type TabMetadata } from '@koora/db';

export interface WorkbookJobData {
  workbookId: string;
  organisationId: string;
  /** Who asked for the import, for the links it makes. */
  userId?: string;
}

/** The tabs of a workbook, in the order they were chosen. Scoped to one organisation. */
export async function workbookRuns({ workbookId, organisationId }: WorkbookJobData) {
  const runs = await prisma.importRun.findMany({
    where: { dataSource: { organisationId }, metadata: { path: ['workbook'], equals: workbookId } },
    select: { id: true, status: true, dataSourceId: true, metadata: true },
  });
  return runs
    .map((r) => ({ ...r, metadata: (r.metadata ?? {}) as TabMetadata }))
    .sort((a, b) => (a.metadata.position ?? 0) - (b.metadata.position ?? 0));
}

/** Changes some of a run's metadata, leaving what others wrote since it was read. */
export async function patchMetadata(importRunId: string, patch: TabMetadata): Promise<void> {
  const { metadata } = await prisma.importRun.findUniqueOrThrow({ where: { id: importRunId }, select: { metadata: true } });
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { metadata: JSON.parse(JSON.stringify({ ...((metadata ?? {}) as object), ...patch })) },
  });
}

/** Waits before each further try. Google allows 60 reads a minute, which a large workbook can reach. */
export const TAB_RETRY_DELAYS = [5_000, 30_000];

export async function withRetries<T>(work: () => Promise<T>, delays: number[]): Promise<T> {
  for (let n = 0; ; n += 1) {
    try {
      return await work();
    } catch (err) {
      if (n >= delays.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, delays[n]));
    }
  }
}

export async function failRun(importRunId: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await prisma.importRun.update({
    where: { id: importRunId },
    data: { status: 'FAILED', completedAt: new Date(), errorLog: [message.slice(0, 1000)] },
  });
}
