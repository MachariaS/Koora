import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { googleSheetsConnector, airtableConnector, isRowSourceKind, restApiConnector, pushApiConnector } from '@koora/connectors';
import type { ConnectorAdapter } from '@koora/connectors';
import { addImportJob, importQueueReady, QUEUE_DOWN_MESSAGE, queueDownResponse, queueFailure } from '@/lib/queues';
import { confirmMappingsSchema, parseBody } from '@/lib/validation';
import { MappingError, currentChoices, saveMappingChoices } from '@/lib/mappings';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { findSheetImport } from '@/lib/sheetSources';
import { FILE_DELETED_MESSAGE, fileDeleted } from '@/lib/imports';

function resolveDetectColumnsConnector(kind: string): ConnectorAdapter | null {
  switch (kind) {
    case 'GOOGLE_SHEETS': return googleSheetsConnector;
    case 'AIRTABLE': return airtableConnector;
    case 'REST_API': return restApiConnector;
    case 'PUSH_API': return pushApiConnector;
    default: return null;
  }
}

async function loadDataSource(dataSourceId: string, clerkId: string) {
  const [user, dataSource] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id: dataSourceId } }),
  ]);

  if (!dataSource || dataSource.organisationId !== user?.organisationId) return null;
  return dataSource;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const dataSource = await loadDataSource(dataSourceId, clerkId);
  if (!dataSource) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const fieldMappings = await prisma.fieldMapping.findMany({
    where: { dataSourceId },
    orderBy: { sourceField: 'asc' },
  });

  const ready = fieldMappings.length > 0;
  let sampleRows: Record<string, string[]> = {};

  const connector = resolveDetectColumnsConnector(dataSource.kind);
  if (ready && connector?.detectColumns) {
    try {
      const detected = await connector.detectColumns(dataSource);
      for (const fm of fieldMappings) {
        sampleRows[fm.sourceField] = detected.sampleRows
          .map((row) => row[fm.sourceField] ?? '')
          .filter(Boolean);
      }
    } catch {
      // Sample values are a nice-to-have — if the live fetch fails, return
      // mappings without samples rather than failing the whole request.
      sampleRows = {};
    }
  }

  return NextResponse.json({ ready, fieldMappings, sampleRows });
}

/**
 * Saves a source's column mapping and reads its data again with it (F3.5):
 * a sheet or Airtable base syncs, an upload's file is processed again. People
 * the source already holds are updated in place, matched by ID, email or name.
 * The response carries the previous mapping, so the change can be undone by
 * posting it back.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;
  const dataSource = await loadDataSource(dataSourceId, clerkId);
  if (!dataSource) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const parsed = await parseBody(request, confirmMappingsSchema);
  if ('error' in parsed) return parsed.error;
  const { mappings } = parsed.data;

  // An upload is read again from its file, so there must be one, and no import of it running.
  let file: Record<string, unknown> | null = null;
  if (dataSource.kind === 'CSV') {
    const runs = await prisma.importRun.findMany({
      where: { dataSourceId },
      orderBy: { createdAt: 'desc' },
      select: { status: true, metadata: true },
      take: 20,
    });
    if (runs.some((r) => r.status !== 'COMPLETE' && r.status !== 'FAILED')) {
      return NextResponse.json(
        { error: 'This file is still being imported. Change the mapping when the import finishes.' },
        { status: 409 },
      );
    }
    const latest = runs.find((r) => (r.metadata as Record<string, unknown> | null)?.fileKey);
    const meta = (latest?.metadata ?? null) as Record<string, unknown> | null;
    if (!meta) {
      return NextResponse.json({ error: 'This upload has no file to read again. Upload it again instead.' }, { status: 409 });
    }
    if (meta.datasetTarget || meta.hiringTarget) {
      return NextResponse.json(
        { error: `This file was imported as ${meta.hiringTarget ? 'hiring records' : 'a dataset'}, which has no column mapping to change.` },
        { status: 409 },
      );
    }
    if (fileDeleted(meta)) return NextResponse.json({ error: FILE_DELETED_MESSAGE }, { status: 409 });
    file = { fileName: meta.fileName, fileSize: meta.fileSize, fileKey: meta.fileKey, ext: meta.ext, remap: true };
  }

  if (isRowSourceKind(dataSource.kind)) {
    const sheet = await findSheetImport(dataSourceId);
    if (sheet && sheet.state !== 'people') {
      return NextResponse.json({ error: 'This source holds other data than people, so its columns are mapped on its import page.' }, { status: 409 });
    }
  }

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const previous = await currentChoices(dataSourceId);

  // Only mappings of this data source are touched.
  try {
    await saveMappingChoices(dataSourceId, mappings);
  } catch (err) {
    if (err instanceof MappingError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }
  await audit(manager, 'source.mapping', { type: 'source', id: dataSourceId, label: dataSource.name }, { fields: mappings.length });

  if (file) {
    const importRun = await prisma.importRun.create({
      data: { dataSourceId, status: 'QUEUED', startedAt: new Date(), metadata: JSON.parse(JSON.stringify(file)) },
    });
    const job = await addImportJob('process-import', { importRunId: importRun.id }).catch(queueFailure);
    if (job instanceof NextResponse) {
      await prisma.importRun.update({ where: { id: importRun.id }, data: { status: 'FAILED', completedAt: new Date(), errorLog: [QUEUE_DOWN_MESSAGE] } });
      return job;
    }
    return NextResponse.json({ ok: true, previous, importRunId: importRun.id });
  }

  const job = await addImportJob('connector-sync', { dataSourceId }).catch(queueFailure);
  if (job instanceof NextResponse) return job;

  return NextResponse.json({ ok: true, previous });
}
