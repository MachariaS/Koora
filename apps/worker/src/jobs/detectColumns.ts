import type { Job } from 'bullmq';
import { prisma } from '@koora/db';
import { resolveConnector } from '../lib/resolveConnector.js';
import { saveFieldMappings, suggestFieldMappings } from '../lib/mappingSuggestions.js';

export interface DetectColumnsJobData {
  dataSourceId: string;
}

export async function detectColumnsProcessor(job: Job<DetectColumnsJobData>): Promise<void> {
  const { dataSourceId } = job.data;

  const dataSource = await prisma.dataSource.findUnique({ where: { id: dataSourceId } });
  if (!dataSource) throw new Error(`DataSource ${dataSourceId} not found`);

  const connector = resolveConnector(dataSource.kind);
  if (!connector.detectColumns) {
    console.log(`[detectColumns] ${dataSource.kind}/${dataSourceId}: connector has no detectColumns, skipping`);
    return;
  }

  try {
    const { columns, sampleRows } = await connector.detectColumns(dataSource);

    const { suggestions, aiColumns } = await suggestFieldMappings({
      columns,
      sampleRows,
      organisationId: dataSource.organisationId,
    });
    await saveFieldMappings(dataSourceId, suggestions);

    console.log(
      `[detectColumns] ${dataSource.kind}/${dataSourceId}: ${columns.length} columns ` +
      `(${aiColumns} sent to AI)`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[detectColumns] ${dataSource.kind}/${dataSourceId} failed:`, message);
    await prisma.dataSource.update({ where: { id: dataSourceId }, data: { status: 'ERROR' } });
    throw err;
  }
}
