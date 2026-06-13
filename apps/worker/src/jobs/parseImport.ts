import type { Job } from 'bullmq';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { prisma } from '@koora/db';
import { readImportFile } from '@koora/storage';
import { suggestColumnMappings } from '../lib/ai/columnMapper.js';
import { suggestCanonical } from '../lib/columnSuggestion.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ParseImportJobData {
  importRunId: string;
  fileKey: string;
  organisationId: string;
}

type SampleRow = Record<string, string | number | boolean | null>;

// ── File parsers ──────────────────────────────────────────────────────────────

interface ParsedFile {
  columns: string[];
  sampleRows: SampleRow[];
  totalRows: number;
}

function parseCsv(content: string): ParsedFile {
  const result = Papa.parse<SampleRow>(content, {
    header: true,
    skipEmptyLines: true,
    preview: 6,
  });

  const columns = result.meta.fields ?? [];
  const sampleRows = result.data.slice(0, 5);

  const full = Papa.parse<SampleRow>(content, { header: true, skipEmptyLines: true });
  const totalRows = full.data.length;

  return { columns, sampleRows, totalRows };
}

function parseXlsx(data: Buffer): ParsedFile {
  const workbook = XLSX.read(data, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName ?? ''];
  if (!sheet) return { columns: [], sampleRows: [], totalRows: 0 };

  const rows = XLSX.utils.sheet_to_json<SampleRow>(sheet, { defval: null });
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const sampleRows = rows.slice(0, 5);

  return { columns, sampleRows, totalRows: rows.length };
}

// ── Job processor ─────────────────────────────────────────────────────────────

export async function parseImportProcessor(job: Job<ParseImportJobData>): Promise<void> {
  const { importRunId, fileKey } = job.data;

  await prisma.importRun.update({
    where: { id: importRunId },
    data: { status: 'PROCESSING' },
  });

  const importRun = await prisma.importRun.findUnique({
    where: { id: importRunId },
    select: { dataSourceId: true, metadata: true },
  });
  if (!importRun) throw new Error(`ImportRun ${importRunId} not found`);

  const meta = (importRun.metadata ?? {}) as { ext?: string };
  const isXlsx = meta.ext === 'xlsx' || fileKey.endsWith('.xlsx');

  const data = await readImportFile(fileKey);
  const { columns, sampleRows, totalRows } = isXlsx
    ? parseXlsx(data)
    : parseCsv(data.toString('utf-8'));

  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      metadata: {
        ...(importRun.metadata as object),
        columns,
        sampleRows,
        totalRows,
      },
    },
  });

  const { dataSourceId } = importRun;

  // ── Pass 1: string-similarity matching ─────────────────────────────────────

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
      organisationId: job.data.organisationId,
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

  await prisma.importRun.update({
    where: { id: importRunId },
    data: { status: 'MAPPED_PENDING', rowsTotal: totalRows },
  });

  console.log(
    `[parseImport] ${importRunId}: ${columns.length} columns (${lowConfidenceCols.length} sent to AI), ${totalRows} rows`,
  );
}
