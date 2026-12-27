import { decryptCredentials, isRowSourceKind } from '@koora/connectors';
import { prisma } from '@koora/db';

/**
 * Where a spreadsheet tab or Airtable table chosen as "other data" stands. Its columns are
 * mapped on the import page, so the source has an import run with `sheet: true`:
 *  - pending: columns are being read, or wait to be mapped
 *  - failed: the columns could not be read; a sync reads them again
 *  - dataset: mapped to a dataset, or to jobs, applications or offers (K3), which every sync reads again
 *  - people: mapped as people after all
 */
export interface SheetImport {
  importRunId: string;
  state: 'pending' | 'failed' | 'dataset' | 'people';
}

interface SheetRun {
  id: string;
  status: string;
  metadata: unknown;
}

export function sheetImportOf(run: SheetRun | null | undefined, peopleMapped: boolean): SheetImport | null {
  if (!run) return null;
  const meta = run.metadata as { datasetTarget?: unknown; hiringTarget?: unknown } | null;
  const target = meta?.datasetTarget ?? meta?.hiringTarget;
  const state = target ? 'dataset' : peopleMapped ? 'people' : run.status === 'FAILED' ? 'failed' : 'pending';
  return { importRunId: run.id, state };
}

/** Matches the import runs that read a tab or table, not its later syncs. */
export const sheetRunWhere = { metadata: { path: ['sheet'], equals: true } };

/** Where one source's sheet import stands; null when it was never chosen as other data. */
export async function findSheetImport(dataSourceId: string): Promise<SheetImport | null> {
  const run = await prisma.importRun.findFirst({
    where: { dataSourceId, ...sheetRunWhere },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true, metadata: true },
  });
  if (!run) return null;
  const confirmed = await prisma.fieldMapping.count({ where: { dataSourceId, confirmedByUser: true } });
  return sheetImportOf(run, confirmed > 0);
}

/** Whether a tab's column headers look like a list of people. Only a starting choice. */
export function looksLikePeopleHeaders(headers: string[]): boolean {
  const has = (re: RegExp) => headers.some((h) => re.test(h));
  // Candidates have names and emails too, but would be counted as employees.
  if (has(/^(candidate|applicant)\b/i)) return false;
  return (
    has(/^(full|employee|staff|first|last|worker)?\s*names?$/i) &&
    has(/e-?mail|department|job\s*title|position|designation|start\s*date|hire|joined|manager|(employee|staff)\s*(id|no|number)/i)
  );
}

export type NextSync =
  | { error: string }
  | { name: 'connector-sync' | 'detect-columns'; data: { dataSourceId: string } }
  | { name: 'parse-import'; data: { importRunId: string; organisationId: string } };

/**
 * The job that "Sync now" needs. A spreadsheet, Airtable or REST API source has its
 * columns found and mapped before its first real sync.
 */
export async function nextSyncJob(source: { id: string; kind: string; organisationId: string }): Promise<NextSync> {
  const { id: dataSourceId, kind, organisationId } = source;
  if (!isRowSourceKind(kind)) return { name: 'connector-sync', data: { dataSourceId } };

  const sheet = await findSheetImport(dataSourceId);
  if (sheet?.state === 'pending') return { error: 'Map its columns first.' };
  if (sheet?.state === 'failed') {
    await prisma.importRun.update({ where: { id: sheet.importRunId }, data: { status: 'QUEUED', completedAt: null } });
    return { name: 'parse-import', data: { importRunId: sheet.importRunId, organisationId } };
  }
  if (sheet?.state !== 'dataset' && (await prisma.fieldMapping.count({ where: { dataSourceId } })) === 0) {
    if (kind === 'AIRTABLE') {
      const { credentials } = await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSourceId }, select: { credentials: true } });
      if (!decryptCredentials<{ tableIdOrName?: string }>(credentials, organisationId).tableIdOrName) {
        return { error: 'Choose which tables to read first.' };
      }
    }
    return { name: 'detect-columns', data: { dataSourceId } };
  }
  return { name: 'connector-sync', data: { dataSourceId } };
}
