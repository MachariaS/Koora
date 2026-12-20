import { prisma } from '@koora/db';

/**
 * Where a Google Sheets tab chosen as "other data" stands. Its columns are
 * mapped on the import page, so the source has an import run with `sheet: true`:
 *  - pending: columns are being read, or wait to be mapped
 *  - failed: the columns could not be read; a sync reads them again
 *  - dataset: mapped to a dataset, which every sync replaces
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
  const target = (run.metadata as { datasetTarget?: unknown } | null)?.datasetTarget;
  const state = target ? 'dataset' : peopleMapped ? 'people' : run.status === 'FAILED' ? 'failed' : 'pending';
  return { importRunId: run.id, state };
}

/** Matches the import runs that read a Google Sheets tab, not its later syncs. */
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
  return (
    has(/^(full|employee|staff|first|last|worker)?\s*names?$/i) &&
    has(/e-?mail|department|job\s*title|position|designation|start\s*date|hire|joined|manager|(employee|staff)\s*(id|no|number)/i)
  );
}
