import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { findSheetImport } from '@/lib/sheetSources';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;

  const [user, dataSource] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id: dataSourceId }, select: { organisationId: true, kind: true, name: true } }),
  ]);

  if (!dataSource || dataSource.organisationId !== user?.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  if (!['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE'].includes(dataSource.kind)) {
    return NextResponse.json(
      { error: `Manual sync is not supported for ${dataSource.kind} sources.` },
      { status: 400 },
    );
  }

  // A tab of other data is mapped on the import page first (its columns are read again if that failed).
  const sheet = dataSource.kind === 'GOOGLE_SHEETS' ? await findSheetImport(dataSourceId) : null;
  if (sheet?.state === 'pending') {
    return NextResponse.json({ error: 'Map this tab’s columns first.' }, { status: 409 });
  }
  if (sheet?.state === 'failed') {
    const { importRunId } = sheet;
    await prisma.importRun.update({ where: { id: importRunId }, data: { status: 'QUEUED', completedAt: null } });
    const job = await getImportQueue().add('parse-import', { importRunId, organisationId: dataSource.organisationId }, IMPORT_JOB_OPTIONS);
    return NextResponse.json({ jobId: job.id, jobName: 'parse-import', importRunId });
  }

  // Spreadsheet-like sources need their columns mapped before the first real
  // sync. If no FieldMapping rows exist yet (e.g. a source connected before
  // this flow existed), detect columns instead so the user can map them.
  if (sheet?.state !== 'dataset' && (dataSource.kind === 'GOOGLE_SHEETS' || dataSource.kind === 'AIRTABLE')) {
    const fieldMappingCount = await prisma.fieldMapping.count({ where: { dataSourceId } });
    if (fieldMappingCount === 0) {
      const job = await getImportQueue().add('detect-columns', { dataSourceId }, IMPORT_JOB_OPTIONS);
      return NextResponse.json({ jobId: job.id, jobName: 'detect-columns' });
    }
  }

  const job = await getImportQueue().add('connector-sync', { dataSourceId }, IMPORT_JOB_OPTIONS);
  await audit(manager, 'source.sync', { type: 'source', id: dataSourceId, label: dataSource.name });

  return NextResponse.json({ jobId: job.id, jobName: 'connector-sync' });
}
