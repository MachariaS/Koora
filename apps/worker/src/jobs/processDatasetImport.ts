// Imports a file into a custom dataset (F3.2). The mapping screen saved the
// target dataset and its columns in ImportRun.metadata.datasetTarget. Rows are
// added in one transaction, each tagged with its data source and import run,
// so a failed import adds nothing and every row can be traced to its file.

import {
  buildAttributes,
  ensureFieldDefinitions,
  MAX_DATASET_IMPORT_ROWS,
  prisma,
  recordActivation,
  recordEnumValues,
  type DatasetTarget,
} from '@koora/db';
import { readPeriod } from '../lib/datasetSuggestions.js';

type RawRow = Record<string, string | number | boolean | null | undefined>;

const CHUNK = 1000;

export async function processDatasetImport(params: {
  importRunId: string;
  organisationId: string;
  dataSourceId: string;
  target: DatasetTarget;
  rows: RawRow[];
}): Promise<void> {
  const { importRunId, organisationId, dataSourceId, target, rows } = params;

  const fail = async (error: string) => {
    await prisma.importRun.update({
      where: { id: importRunId },
      data: { status: 'FAILED', rowsTotal: rows.length, rowsProcessed: 0, rowsFailed: rows.length, completedAt: new Date(), errorLog: [{ row: 0, error }] },
    });
    console.warn(`[processImport] ${importRunId}: ${error}`);
  };

  // Scoped to the organisation: a target naming another org's dataset finds nothing.
  const dataset = await prisma.dataset.findFirst({ where: { id: target.datasetId, organisationId } });
  if (!dataset) return fail('The dataset for this import no longer exists.');
  if (rows.length > MAX_DATASET_IMPORT_ROWS) {
    return fail(`This file has ${rows.length.toLocaleString()} rows; a dataset import takes up to ${MAX_DATASET_IMPORT_ROWS.toLocaleString()}.`);
  }

  const columns = await ensureFieldDefinitions(prisma, {
    organisationId,
    entity: dataset.key as `ds_${string}`,
    dataSourceId,
    mappings: target.columns.map((c) => ({
      sourceField: c.sourceField,
      canonicalField: `custom:${c.key}`,
      customLabel: c.label,
      customType: c.type,
      sensitiveCategory: null,
    })),
  });
  if (columns.length === 0) return fail('No columns were chosen for this dataset.');

  const values: Array<Record<string, string | number> | undefined> = [];
  const data: Array<{ organisationId: string; datasetId: string; dataSourceId: string; importRunId: string; attributes: Record<string, string | number> }> = [];
  const errorLog: { row: number; error: string }[] = [];
  rows.forEach((row, i) => {
    const raw: RawRow = { ...row };
    for (const c of columns) {
      if (c.type === 'date') raw[c.sourceField] = readPeriod(raw[c.sourceField])?.toISOString() ?? null;
    }
    const attributes = buildAttributes(raw, columns);
    if (!attributes) {
      if (errorLog.length < 100) errorLog.push({ row: i + 2, error: 'No values in the chosen columns' });
      return;
    }
    values.push(attributes);
    data.push({ organisationId, datasetId: dataset.id, dataSourceId, importRunId, attributes });
  });

  await prisma.$transaction(
    Array.from({ length: Math.ceil(data.length / CHUNK) }, (_, i) => prisma.datasetRow.createMany({ data: data.slice(i * CHUNK, (i + 1) * CHUNK) })),
  );
  await recordEnumValues(prisma, organisationId, dataset.key as `ds_${string}`, columns, values);

  const rowsFailed = rows.length - data.length;
  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      status: data.length === 0 && rows.length > 0 ? 'FAILED' : 'COMPLETE',
      rowsTotal: rows.length,
      rowsProcessed: data.length,
      rowsFailed,
      completedAt: new Date(),
      ...(errorLog.length > 0 && { errorLog }),
    },
  });
  if (data.length > 0) await recordActivation(prisma, organisationId, 'IMPORT_COMPLETED');
  await prisma.dataSource.update({ where: { id: dataSourceId }, data: { status: 'ACTIVE', lastSyncedAt: new Date() } });
  await prisma.dataset.update({ where: { id: dataset.id }, data: { updatedAt: new Date() } });

  console.log(`[processImport] ${importRunId}: ${data.length}/${rows.length} rows added to dataset ${dataset.key}, ${rowsFailed} skipped`);
}
