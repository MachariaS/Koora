import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { confirmMappingsSchema, parseBody } from '@/lib/validation';
import { MappingError, saveMappingChoices } from '@/lib/mappings';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { FILE_DELETED_MESSAGE, fileDeleted } from '@/lib/imports';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;

  const importRun = await prisma.importRun.findUnique({
    where: { id: importRunId },
    include: { dataSource: { select: { organisationId: true, name: true } } },
  });
  if (!importRun) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Authorisation: user must belong to the same org
  const user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { organisationId: true },
  });
  if (user?.organisationId !== importRun.dataSource.organisationId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  if (fileDeleted(importRun.metadata)) return NextResponse.json({ error: FILE_DELETED_MESSAGE }, { status: 409 });

  const parsed = await parseBody(request, confirmMappingsSchema);
  if ('error' in parsed) return parsed.error;
  const { mappings } = parsed.data;

  // Nothing is saved unless the import can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  // Only mappings of this import's data source are touched.
  try {
    await saveMappingChoices(importRun.dataSourceId, mappings);
  } catch (err) {
    if (err instanceof MappingError) return NextResponse.json({ error: err.message }, { status: 422 });
    throw err;
  }

  // Importing as people wins over an earlier choice to import a dataset (F3.2) or hiring records (K3).
  const meta = (importRun.metadata ?? {}) as Record<string, unknown>;
  if (meta.datasetTarget || meta.hiringTarget) {
    const { datasetTarget: _dropped, hiringTarget: _hiring, ...rest } = meta;
    await prisma.importRun.update({ where: { id: importRunId }, data: { metadata: JSON.parse(JSON.stringify(rest)) } });
  }

  // Enqueue the processing job
  const job = await addImportJob('process-import', { importRunId }).catch(queueFailure);
  if (job instanceof NextResponse) return job;
  await audit(manager, 'import.confirm', { type: 'import', id: importRunId, label: importRun.dataSource.name }, {
    as: 'people',
    fields: mappings.length,
  });

  return NextResponse.json({ ok: true });
}
