import type { Job } from 'bullmq';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { prisma } from '@koora/db';
import { readImportFile } from '@koora/storage';
import { saveFieldMappings, suggestFieldMappings } from '../lib/mappingSuggestions.js';
import { draftDataset, looksLikePeople, suggestDataset } from '../lib/datasetSuggestions.js';

/** Rows read to propose a dataset's column types and time grain. */
const DRAFT_ROWS = 500;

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
  /** The first DRAFT_ROWS rows, for the dataset proposal. Not stored. */
  rows: SampleRow[];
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

  return { columns, sampleRows, totalRows, rows: full.data.slice(0, DRAFT_ROWS) };
}

function parseXlsx(data: Buffer): ParsedFile {
  const workbook = XLSX.read(data, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName ?? ''];
  if (!sheet) return { columns: [], sampleRows: [], totalRows: 0, rows: [] };

  const rows = XLSX.utils.sheet_to_json<SampleRow>(sheet, { defval: null });
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const sampleRows = rows.slice(0, 5);

  return { columns, sampleRows, totalRows: rows.length, rows: rows.slice(0, DRAFT_ROWS) };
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

  const meta = (importRun.metadata ?? {}) as { ext?: string; fileName?: string };
  const isXlsx = meta.ext === 'xlsx' || fileKey.endsWith('.xlsx');

  const data = await readImportFile(fileKey);
  const { columns, sampleRows, totalRows, rows } = isXlsx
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

  const { suggestions, aiColumns } = await suggestFieldMappings({
    columns,
    sampleRows,
    organisationId: job.data.organisationId,
  });
  await saveFieldMappings(dataSourceId, suggestions);

  // People data, or a custom dataset (F3.2)? The AI is asked to name a
  // dataset only when the file does not look like people.
  const people = looksLikePeople(suggestions);
  const fileName = meta.fileName ?? fileKey;
  const datasetDraft = people
    ? draftDataset(fileName, columns, rows)
    : await suggestDataset({ organisationId: job.data.organisationId, fileName, columns, rows });
  const current = await prisma.importRun.findUnique({ where: { id: importRunId }, select: { metadata: true } });
  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      metadata: {
        ...((current?.metadata ?? {}) as object),
        suggestedTarget: people ? 'people' : 'dataset',
        datasetDraft: JSON.parse(JSON.stringify(datasetDraft)),
      },
    },
  });

  await prisma.importRun.update({
    where: { id: importRunId },
    data: { status: 'MAPPED_PENDING', rowsTotal: totalRows },
  });

  console.log(
    `[parseImport] ${importRunId}: ${columns.length} columns (${aiColumns} sent to AI), ${totalRows} rows`,
  );
}
