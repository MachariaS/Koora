import { NextRequest, NextResponse } from 'next/server';
import { encryptCredentials, findTemplate, previewRestApi, RestApiError, type RestApiCredentials } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { addImportJob, importQueueReady, queueDownResponse } from '@/lib/queues';
import { parseBody, templateConnectSchema } from '@/lib/validation';

/**
 * Connects an HR system by its ready-made template (F12). The person gives
 * only their keys: the address, paging and columns are the template's, so the
 * people are read at once with no mapping step. Owners and Admins only.
 */
export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const { organisationId } = manager;

  const parsed = await parseBody(request, templateConnectSchema);
  if ('error' in parsed) return parsed.error;
  const template = findTemplate(parsed.data.template);
  if (!template?.live) return NextResponse.json({ error: 'Koora cannot connect to that system yet.' }, { status: 404 });
  const missing = template.keys.find((k) => !parsed.data.keys[k.id]);
  if (missing) return NextResponse.json({ error: `${missing.label} is required.` }, { status: 422 });

  const creds: RestApiCredentials = {
    url: template.url,
    auth: template.auth(parsed.data.keys),
    rowsPath: template.rowsPath,
    pagination: template.pagination,
    template: template.id,
  };
  try {
    await previewRestApi(creds);
  } catch (err) {
    if (err instanceof RestApiError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.error('[template/connect] could not read the system:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: `Koora could not read ${template.name}.` }, { status: 502 });
  }

  // Nothing is saved unless the first sync can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId,
      name: parsed.data.name || template.name,
      kind: 'REST_API',
      status: 'PENDING',
      credentials: encryptCredentials(creds, organisationId),
      fieldMappings: {
        create: Object.entries(template.fields).map(([canonicalField, sourceField]) => ({ canonicalField, sourceField, confidence: 1, confirmedByUser: true })),
      },
    },
    select: { id: true, name: true },
  });
  try {
    await addImportJob('connector-sync', { dataSourceId: dataSource.id });
  } catch (err) {
    // The source is saved and mapped, so "Sync now" starts it again.
    console.error('[template/connect] could not queue the sync:', err instanceof Error ? err.message : err);
  }

  await recordActivation(prisma, organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: dataSource.name }, { kind: template.name });
  return NextResponse.json({ dataSourceId: dataSource.id });
}
