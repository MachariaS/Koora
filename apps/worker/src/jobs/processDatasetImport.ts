// Imports a file into a custom dataset (F3.2). The mapping screen saved the
// target dataset and its columns in ImportRun.metadata.datasetTarget. Rows are
// added in one transaction, each tagged with its data source and import run,
// so a failed import adds nothing and every row can be traced to its file.
//
// A spreadsheet tab or Airtable table is read again on every sync, so its rows replace the ones
// it brought before. One that is empty or has lost a column changes nothing.

import { createDatasetLink, DatasetLinkError } from '@koora/analytics';
import {
  applyCleanup,
  buildAttributes,
  ensureFieldDefinitions,
  MAX_DATASET_IMPORT_ROWS,
  prisma,
  recordActivation,
  recordEnumValues,
  restrictPay,
  type DatasetTarget,
} from '@koora/db';
import { readPeriod } from '../lib/datasetSuggestions.js';
import { markImportFailed, recordImportOutcome } from '../lib/importOutcome.js';

type RawRow = Record<string, string | number | boolean | null | undefined>;

const CHUNK = 1000;

export async function processDatasetImport(params: {
  importRunId: string;
  organisationId: string;
  dataSourceId: string;
  target: DatasetTarget;
  rows: RawRow[];
  /** Replace the rows this source brought before, rather than adding to them. */
  replace?: boolean;
}): Promise<{ error: string | null }> {
  const { importRunId, organisationId, dataSourceId, target, rows, replace = false } = params;

  const fail = async (error: string) => {
    await prisma.importRun.update({
      where: { id: importRunId },
      data: { status: 'FAILED', rowsTotal: rows.length, rowsProcessed: 0, rowsFailed: rows.length, completedAt: new Date(), errorLog: [{ row: 0, error }] },
    });
    await markImportFailed(dataSourceId, error);
    console.warn(`[processImport] ${importRunId}: ${error}`);
    return { error };
  };

  // Scoped to the organisation: a target naming another org's dataset finds nothing.
  const dataset = await prisma.dataset.findFirst({ where: { id: target.datasetId, organisationId } });
  if (!dataset) return fail('The dataset for this import no longer exists.');
  if (rows.length > MAX_DATASET_IMPORT_ROWS) {
    return fail(`This ${replace ? 'source' : 'file'} has ${rows.length.toLocaleString()} rows; a dataset import takes up to ${MAX_DATASET_IMPORT_ROWS.toLocaleString()}.`);
  }

  if (replace) {
    if (rows.length === 0) return fail('This source has no rows. The rows already in Koora were kept.');
    const gone = target.columns.find((c) => !(c.sourceField in rows[0]!));
    if (gone) return fail(`This source no longer has a column called "${gone.sourceField}". The rows already in Koora were kept.`);
  }

  const known = await prisma.fieldDefinition.findMany({ where: { organisationId, entity: dataset.key }, select: { key: true } });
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
  // New pay columns are for Owners and Admins from the start (F5), before any row is saved.
  await restrictPay(prisma, dataset, new Set(known.map((d) => d.key)));

  const values: Array<Record<string, string | number> | undefined> = [];
  const data: Array<{ organisationId: string; datasetId: string; dataSourceId: string; importRunId: string; attributes: Record<string, string | number> }> = [];
  const errorLog: { row: number; error: string }[] = [];
  // Clean-up rules the person kept (D3.4), on the whole file rather than the rows they were found in.
  const rulesOf = new Map(target.columns.map((c) => [c.sourceField, c.cleanup]));
  const cleaned = applyCleanup(
    rows,
    columns.map((c) => ({ sourceField: c.sourceField, type: c.type, known: c.allowedValues, cleanup: rulesOf.get(c.sourceField) })),
    target.rowCleanup,
  );
  cleaned.rows.forEach(({ row: raw, index: i }) => {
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

  if (replace && data.length === 0) return fail('The chosen columns are empty in this source. The rows already in Koora were kept.');

  await prisma.$transaction([
    ...(replace
      ? [
          // Two syncs at once take turns, so the second replaces the first one's rows instead of adding to them.
          prisma.$queryRaw`SELECT "id" FROM "DataSource" WHERE "id" = ${dataSourceId} FOR UPDATE`,
          prisma.datasetRow.deleteMany({ where: { organisationId, dataSourceId } }),
        ]
      : []),
    ...Array.from({ length: Math.ceil(data.length / CHUNK) }, (_, i) => prisma.datasetRow.createMany({ data: data.slice(i * CHUNK, (i + 1) * CHUNK) })),
  ]);
  await recordEnumValues(prisma, organisationId, dataset.key as `ds_${string}`, columns, values);

  // Links come last: they are checked against the rows now in the dataset.
  const linkProblems = data.length > 0 ? await makeLinks(organisationId, dataset.key, target) : [];

  // Rows a rule left out are not failures.
  const rowsFailed = cleaned.rows.length - data.length;
  const run = await prisma.importRun.findUnique({ where: { id: importRunId }, select: { metadata: true } });
  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      metadata: { ...((run?.metadata ?? {}) as object), cleanup: { ...cleaned.summary }, ...(linkProblems.length ? { linkProblems } : {}) },
      status: data.length === 0 && rows.length > 0 ? 'FAILED' : 'COMPLETE',
      rowsTotal: rows.length,
      rowsProcessed: data.length,
      rowsFailed,
      completedAt: new Date(),
      ...(errorLog.length > 0 && { errorLog }),
    },
  });
  if (data.length > 0) await recordActivation(prisma, organisationId, 'IMPORT_COMPLETED');
  // Active when any row went in; in error, with the first reason, when none did (K10).
  await recordImportOutcome(dataSourceId, {
    rowsTotal: rows.length,
    rowsImported: data.length,
    firstError: errorLog[0] && `Row ${errorLog[0].row}: ${errorLog[0].error}`,
  });
  await prisma.dataset.update({ where: { id: dataset.id }, data: { updatedAt: new Date() } });

  console.log(`[processImport] ${importRunId}: ${data.length}/${rows.length} rows added to dataset ${dataset.key}, ${rowsFailed} skipped`);
  return { error: null };
}

/** Makes the links chosen on the mapping page. One that cannot be made is reported and never fails the import. */
async function makeLinks(organisationId: string, datasetKey: string, target: DatasetTarget): Promise<string[]> {
  if (!target.confirmedByUserId) return [];
  const problems: string[] = [];
  for (const link of target.links ?? []) {
    try {
      await createDatasetLink(organisationId, target.confirmedByUserId, `${datasetKey}.attr.${link.key}`, link.fieldKey);
    } catch (err) {
      if (!(err instanceof DatasetLinkError)) console.error('[processImport] link failed', err instanceof Error ? err.message : err);
      problems.push(err instanceof DatasetLinkError ? err.message : 'A link could not be made. You can add it in Settings.');
    }
  }
  return problems;
}
