import type { Job } from 'bullmq';
import { prisma } from '@talent-analytics/db';
import { resolveConnector } from '../lib/resolveConnector.js';
import { suggestCanonical } from '../lib/columnSuggestion.js';
import { suggestColumnMappings } from '../lib/ai/columnMapper.js';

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

    // ── Pass 1: string-similarity matching ───────────────────────────────────

    interface ColumnResult {
      sourceField: string;
      field: string | null;
      confidence: number;
      aiSuggested: boolean;
    }

    const columnResults: ColumnResult[] = columns.map((sourceField) => {
      const { field, confidence } = suggestCanonical(sourceField);
      return { sourceField, field, confidence, aiSuggested: false };
    });

    // ── Pass 2: AI enhancement for low-confidence columns ─────────────────────

    const lowConfidenceCols = columnResults
      .filter((c) => c.confidence < 0.7)
      .map((c) => ({
        name: c.sourceField,
        sampleValues: sampleRows
          .map((r) => String(r[c.sourceField] ?? ''))
          .filter(Boolean)
          .slice(0, 3),
      }));

    if (lowConfidenceCols.length > 0) {
      const aiSuggestions = await suggestColumnMappings({
        sourceColumns: lowConfidenceCols,
        organisationId: dataSource.organisationId,
      });

      for (const ai of aiSuggestions) {
        const col = columnResults.find((c) => c.sourceField === ai.sourceField);
        if (col && ai.confidence > col.confidence) {
          col.field = ai.canonicalField;
          col.confidence = ai.confidence;
          col.aiSuggested = true;
        }
      }
    }

    // ── Upsert FieldMappings ───────────────────────────────────────────────────

    for (const col of columnResults) {
      const existing = await prisma.fieldMapping.findUnique({
        where: { dataSourceId_sourceField: { dataSourceId, sourceField: col.sourceField } },
        select: { confirmedByUser: true },
      });

      if (existing?.confirmedByUser) continue;

      await prisma.fieldMapping.upsert({
        where: { dataSourceId_sourceField: { dataSourceId, sourceField: col.sourceField } },
        create: {
          dataSourceId,
          sourceField: col.sourceField,
          canonicalField: col.field ?? '',
          confidence: col.confidence,
          confirmedByUser: false,
          aiSuggested: col.aiSuggested,
        },
        update: {
          canonicalField: col.field ?? '',
          confidence: col.confidence,
          confirmedByUser: false,
          aiSuggested: col.aiSuggested,
        },
      });
    }

    console.log(
      `[detectColumns] ${dataSource.kind}/${dataSourceId}: ${columns.length} columns ` +
      `(${lowConfidenceCols.length} sent to AI)`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[detectColumns] ${dataSource.kind}/${dataSourceId} failed:`, message);
    await prisma.dataSource.update({ where: { id: dataSourceId }, data: { status: 'ERROR' } });
    throw err;
  }
}
