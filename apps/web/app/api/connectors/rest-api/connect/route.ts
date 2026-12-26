import { NextRequest, NextResponse } from 'next/server';
import { encryptCredentials, previewRestApi, RestApiError, type RestApiCredentials } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { addImportJob, importQueueReady, queueDownResponse } from '@/lib/queues';
import { parseBody, restApiConnectSchema } from '@/lib/validation';

/**
 * Connects any REST API that answers with JSON (D1.3). The first page is read
 * to check the settings; then the rows go to the import page, where they become
 * a dataset or people, and every sync reads all pages again.
 */
export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const { organisationId } = manager;

  const parsed = await parseBody(request, restApiConnectSchema);
  if ('error' in parsed) return parsed.error;
  const { name, ...settings } = parsed.data;
  const creds: RestApiCredentials = settings;

  let columns: string[];
  try {
    ({ columns } = await previewRestApi(creds));
  } catch (err) {
    if (err instanceof RestApiError) return NextResponse.json({ error: err.message, suggestions: err.suggestions }, { status: 422 });
    console.error('[rest-api/connect] could not read the API:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Koora could not read the API.' }, { status: 502 });
  }

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const label = (name || new URL(creds.url).hostname).slice(0, 120);
  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId,
      name: label,
      kind: 'REST_API',
      status: 'PENDING',
      credentials: encryptCredentials(creds, organisationId),
    },
    select: { id: true },
  });
  const run = await prisma.importRun.create({
    data: { dataSourceId: dataSource.id, status: 'QUEUED', startedAt: new Date(), metadata: { fileName: label, sheet: true } },
    select: { id: true },
  });
  try {
    await addImportJob('parse-import', { importRunId: run.id, organisationId });
  } catch (err) {
    console.error('[rest-api/connect] could not queue the import:', err instanceof Error ? err.message : err);
    await prisma.importRun.update({
      where: { id: run.id },
      data: { status: 'FAILED', completedAt: new Date(), errorLog: ['The import could not be queued. Start it again.'] },
    });
  }

  await recordActivation(prisma, organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label }, {
    kind: 'REST API',
    host: new URL(creds.url).hostname,
    auth: creds.auth.type,
    columns: columns.length,
  });

  return NextResponse.json({ dataSourceId: dataSource.id, importRunId: run.id });
}
