import type { Job } from 'bullmq';
import { prisma } from '@koora/db';
import { deleteImportFile, listImportFiles } from '@koora/storage';

/**
 * How long an uploaded file is kept after the last import that read it. While
 * it is kept, an upload's mapping can be edited and the file read again (F3.5).
 */
export const FILE_RETENTION_DAYS = 30;
/** A direct upload no import points to after this long was abandoned (F3.8). */
export const ABANDONED_UPLOAD_HOURS = 24;

export interface FileRetentionResult {
  expired: string[];
  abandoned: string[];
}

type Metadata = Record<string, unknown>;

/**
 * Daily (F3.9): deletes uploaded files no import has read for
 * FILE_RETENTION_DAYS, and marks their import runs so the app can say the
 * file has gone. Editing a mapping starts a new run on the same file, which
 * keeps it for another 30 days. Also deletes direct uploads whose import was
 * never started.
 */
export async function fileRetentionProcessor(_job: Job | null, now = new Date()): Promise<FileRetentionResult> {
  const cutoff = new Date(now.getTime() - FILE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const runs = await prisma.importRun.findMany({ select: { id: true, createdAt: true, metadata: true } });

  // Every run that points at each file.
  const byKey = new Map<string, { id: string; createdAt: Date; metadata: Metadata }[]>();
  for (const run of runs) {
    const metadata = (run.metadata ?? {}) as Metadata;
    if (typeof metadata.fileKey !== 'string') continue;
    const list = byKey.get(metadata.fileKey) ?? [];
    list.push({ id: run.id, createdAt: run.createdAt, metadata });
    byKey.set(metadata.fileKey, list);
  }

  const expired: string[] = [];
  for (const [key, keyRuns] of byKey) {
    if (keyRuns.every((r) => r.metadata.fileDeletedAt)) continue;
    if (keyRuns.some((r) => r.createdAt >= cutoff)) continue;
    await deleteImportFile(key);
    const deletedAt = now.toISOString();
    for (const r of keyRuns) {
      await prisma.importRun.update({
        where: { id: r.id },
        data: { metadata: { ...r.metadata, fileDeletedAt: deletedAt } },
      });
    }
    expired.push(key);
  }

  const abandonedBefore = new Date(now.getTime() - ABANDONED_UPLOAD_HOURS * 60 * 60 * 1000);
  const abandoned: string[] = [];
  for (const file of await listImportFiles('uploads/')) {
    if (byKey.has(file.key) || file.lastModified >= abandonedBefore) continue;
    await deleteImportFile(file.key);
    abandoned.push(file.key);
  }

  if (expired.length || abandoned.length) {
    console.log(`[file-retention] deleted ${expired.length} expired and ${abandoned.length} abandoned file(s)`);
  }
  return { expired, abandoned };
}
