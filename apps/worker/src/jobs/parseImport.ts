import type { Job } from 'bullmq';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { suggestFileLinks } from '@koora/analytics';
import { MAX_DATASET_IMPORT_ROWS, prisma, type DatasetDraft } from '@koora/db';
import { readSourceRows } from '@koora/connectors';
import { readImportFile } from '@koora/storage';
import { saveFieldMappings, suggestFieldMappings } from '../lib/mappingSuggestions.js';
import { draftDataset, looksLikePeople, suggestDataset } from '../lib/datasetSuggestions.js';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ParseImportJobData {
  importRunId: string;
  /** The uploaded file. Missing when the import reads a spreadsheet tab or Airtable table. */
  fileKey?: string;
  organisationId: string;
}

type SampleRow = Record<string, string | number | boolean | null>;

// ── File parsers ──────────────────────────────────────────────────────────────

interface ParsedFile {
  columns: string[];
  sampleRows: SampleRow[];
  totalRows: number;
  /** Every row, for the dataset proposal: totals and odd spellings can be anywhere. Not stored. */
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

  return { columns, sampleRows, totalRows, rows: full.data.slice(0, MAX_DATASET_IMPORT_ROWS) };
}

function parseXlsx(data: Buffer): ParsedFile {
  const workbook = XLSX.read(data, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName ?? ''];
  if (!sheet) return { columns: [], sampleRows: [], totalRows: 0, rows: [] };

  const rows = XLSX.utils.sheet_to_json<SampleRow>(sheet, { defval: null });
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const sampleRows = rows.slice(0, 5);

  return { columns, sampleRows, totalRows: rows.length, rows: rows.slice(0, MAX_DATASET_IMPORT_ROWS) };
}

/** A spreadsheet tab or Airtable table chosen as "other data", read with the source's own sign-in. */
async function parseSheet(dataSourceId: string): Promise<ParsedFile> {
  const dataSource = await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSourceId } });
  const { columns, rows } = await readSourceRows(dataSource, true);
  return { columns, sampleRows: rows.slice(0, 5), totalRows: rows.length, rows: rows.slice(0, MAX_DATASET_IMPORT_ROWS) };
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

  const meta = (importRun.metadata ?? {}) as { ext?: string; fileName?: string; sheet?: boolean };
  let parsed: ParsedFile;
  if (meta.sheet) {
    parsed = await parseSheet(importRun.dataSourceId);
    if (parsed.totalRows === 0) throw new Error('There are no rows to read under the column headers');
  } else {
    if (!fileKey) throw new Error('No fileKey for this import');
    const data = await readImportFile(fileKey);
    const isXlsx = meta.ext === 'xlsx' || fileKey.endsWith('.xlsx');
    parsed = isXlsx ? parseXlsx(data) : parseCsv(data.toString('utf-8'));
  }
  const { columns, sampleRows, totalRows, rows } = parsed;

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
  // dataset only when the file does not look like people. A tab or table gets
  // here because someone chose "other data", so that choice stands.
  const people = !meta.sheet && looksLikePeople(suggestions);
  const fileName = meta.fileName ?? fileKey ?? 'Data';
  const datasetDraft = people
    ? draftDataset(fileName, columns, rows)
    : await suggestDataset({ organisationId: job.data.organisationId, fileName, columns, rows });
  datasetDraft.links = await linksFor(job.data.organisationId, datasetDraft, rows);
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

/** Datasets this file seems to match (D3.4). Only an offer, so a failure never stops the import. */
async function linksFor(organisationId: string, draft: DatasetDraft, rows: SampleRow[]) {
  try {
    return await suggestFileLinks(organisationId, draft.columns.filter((c) => !c.sensitiveCategory), rows);
  } catch (err) {
    console.error('[parseImport] link suggestions failed', err instanceof Error ? err.message : err);
    return [];
  }
}
