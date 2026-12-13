import { extname } from 'path';
import { prisma, recordActivation } from '@koora/db';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';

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

  await getImportQueue().add('parse-import', { importRunId: importRun.id, fileKey, organisationId }, IMPORT_JOB_OPTIONS);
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
