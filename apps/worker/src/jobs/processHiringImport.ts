// Imports jobs, applications or offers from a file, tab, table or API (K3). The
// mapping screen saved the kind and the column of each field in
// ImportRun.metadata.hiringTarget; every sync of the source reads it again.

import { importHiringRows, prisma, recordActivation, type HiringTarget } from '@koora/db';
import { recordImportOutcome } from '../lib/importOutcome.js';

type RawRow = Record<string, string | number | boolean | null | undefined>;

export async function processHiringImport(params: {
  importRunId: string;
  organisationId: string;
  dataSourceId: string;
  target: HiringTarget;
  rows: RawRow[];
}): Promise<{ error: string | null }> {
  const { importRunId, organisationId, dataSourceId, target, rows } = params;
  const result = await importHiringRows(prisma, { organisationId, dataSourceId, target, rows });
  const first = result.errors[0];
  const failed = result.rowsTotal > 0 && result.rowsImported === 0;

  await prisma.importRun.update({
    where: { id: importRunId },
    data: {
      status: failed ? 'FAILED' : 'COMPLETE',
      rowsTotal: result.rowsTotal,
      rowsProcessed: result.rowsImported,
      rowsFailed: result.errors.length,
      completedAt: new Date(),
      ...(result.errors.length > 0 && { errorLog: result.errors.slice(0, 500) }),
    },
  });
  if (result.rowsImported > 0) await recordActivation(prisma, organisationId, 'IMPORT_COMPLETED');
  await recordImportOutcome(dataSourceId, {
    rowsTotal: result.rowsTotal,
    rowsImported: result.rowsImported,
    firstError: first && `Row ${first.row}: ${first.error}`,
  });

  console.log(
    `[processImport] ${importRunId}: ${result.rowsImported}/${result.rowsTotal} ${target.kind} imported, ${result.errors.length} failed, ${result.removed} removed`,
  );
  return { error: failed ? (first ? `Row ${first.row}: ${first.error}` : 'No rows could be imported.') : null };
}
