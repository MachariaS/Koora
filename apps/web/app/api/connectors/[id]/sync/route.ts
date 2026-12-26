import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { addImportJob, importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { nextSyncJob } from '@/lib/sheetSources';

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

  if (!['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(dataSource.kind)) {
    return NextResponse.json(
      { error: `Manual sync is not supported for ${dataSource.kind} sources.` },
      { status: 400 },
    );
  }

  if (!(await importQueueReady())) return queueDownResponse();
  const next = await nextSyncJob({ id: dataSourceId, kind: dataSource.kind, organisationId: dataSource.organisationId });
  if ('error' in next) return NextResponse.json({ error: next.error }, { status: 409 });
  const job = await addImportJob(next.name, next.data).catch(queueFailure);
  if (job instanceof NextResponse) return job;
  if (next.name === 'parse-import') return NextResponse.json({ jobId: job.id, jobName: next.name, importRunId: next.data.importRunId });
  if (next.name === 'detect-columns') return NextResponse.json({ jobId: job.id, jobName: next.name });
  await audit(manager, 'source.sync', { type: 'source', id: dataSourceId, label: dataSource.name });

  return NextResponse.json({ jobId: job.id, jobName: 'connector-sync' });
}
