import type { Job } from 'bullmq';
import * as XLSX from 'xlsx';
import { prisma } from '@koora/db';
import { createTestOrg } from '@koora/db/src/testing';

export const asJob = <T>(data: T) => ({ data }) as Job<T>;

/** Builds an .xlsx file in memory from rows of cells (first row = headers). */
export function xlsxBuffer(rows: unknown[][]): Buffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Staff');
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

/** An organisation with a CSV data source and an import run pointing at `fileKey`. */
export async function createImport(fileKey: string, ext = 'csv') {
  const org = await createTestOrg(prisma, 'Import test');
  const dataSource = await prisma.dataSource.create({
    data: { organisationId: org.id, name: 'Upload', kind: 'CSV' },
  });
  const importRun = await prisma.importRun.create({
    data: { dataSourceId: dataSource.id, status: 'QUEUED', metadata: { fileKey, ext } },
  });
  return { organisationId: org.id, dataSource, importRun };
}

/** Adds another import run for the same data source (a re-upload). */
export async function reimport(dataSourceId: string, fileKey: string, ext = 'csv') {
  return prisma.importRun.create({
    data: { dataSourceId, status: 'QUEUED', metadata: { fileKey, ext } },
  });
}

export async function mapColumns(dataSourceId: string, mappings: Record<string, string>, confirmed = true) {
  await prisma.fieldMapping.createMany({
    data: Object.entries(mappings).map(([sourceField, canonicalField]) => ({
      dataSourceId,
      sourceField,
      canonicalField,
      confirmedByUser: confirmed,
      confidence: 1,
    })),
  });
}
