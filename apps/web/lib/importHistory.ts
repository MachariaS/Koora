import { prisma } from '@koora/db';
import { fileDeleted } from './imports';

export const IMPORTS_PAGE_SIZE = 50;

type RunStatus = 'QUEUED' | 'PROCESSING' | 'MAPPED_PENDING' | 'COMPLETE' | 'FAILED';

export interface ImportRow {
  id: string;
  name: string;
  sourceName: string;
  isUpload: boolean;
  label: string;
  tone: 'good' | 'bad' | 'waiting' | 'busy' | 'off';
  rowsImported: number | null;
  rowsFailed: number;
  createdAt: Date;
  href: string;
  action: string;
}

interface Run {
  id: string;
  status: RunStatus;
  rowsProcessed: number | null;
  rowsFailed: number | null;
  metadata: unknown;
  createdAt: Date;
  dataSource: { name: string; kind: string };
}

/** What the Imports page shows for one upload or sync. */
export function describeImport(run: Run): ImportRow {
  const fileName = (run.metadata as { fileName?: string } | null)?.fileName;
  const workbook = (run.metadata as { workbook?: string } | null)?.workbook;
  const failed = run.rowsFailed ?? 0;
  const view = { href: `/imports/${run.id}`, action: 'View' };
  const state = (): Pick<ImportRow, 'label' | 'tone' | 'href' | 'action'> => {
    switch (run.status) {
      case 'COMPLETE':
        return failed > 0
          ? { label: 'Finished with failed rows', tone: 'waiting', href: view.href, action: 'See failed rows' }
          : { label: 'Complete', tone: 'good', ...view };
      case 'FAILED':
        return { label: 'Failed', tone: 'bad', href: view.href, action: 'See why' };
      case 'MAPPED_PENDING':
        // Its columns can only be confirmed while the file is still kept (F3.9).
        return fileDeleted(run.metadata)
          ? { label: 'Expired before import', tone: 'off', ...view }
          : workbook
            ? { label: 'Waiting for you', tone: 'waiting', href: `/imports/workbook/${workbook}`, action: 'Review workbook' }
            : { label: 'Waiting for you', tone: 'waiting', href: `/imports/${run.id}/map`, action: 'Map columns' };
      case 'PROCESSING':
        return { label: 'Importing', tone: 'busy', ...view };
      case 'QUEUED':
        return { label: 'Queued', tone: 'busy', ...view };
    }
  };
  return {
    id: run.id,
    name: fileName ?? run.dataSource.name,
    sourceName: run.dataSource.name,
    isUpload: run.dataSource.kind === 'CSV',
    rowsImported: run.rowsProcessed,
    rowsFailed: failed,
    createdAt: run.createdAt,
    ...state(),
  };
}

/** The organisation's latest uploads and syncs, newest first. */
export async function listImports(organisationId: string): Promise<ImportRow[]> {
  const runs = await prisma.importRun.findMany({
    where: { dataSource: { organisationId } },
    orderBy: { createdAt: 'desc' },
    take: IMPORTS_PAGE_SIZE,
    select: {
      id: true,
      status: true,
      rowsProcessed: true,
      rowsFailed: true,
      metadata: true,
      createdAt: true,
      dataSource: { select: { name: true, kind: true } },
    },
  });
  return runs.map(describeImport);
}
