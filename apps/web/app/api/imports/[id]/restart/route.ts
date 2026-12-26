import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { restartImport, restartProblem } from '@/lib/imports';
import { importQueueReady, queueDownResponse, queueFailure } from '@/lib/queues';

/** Sends a failed import back to its first step: reading and mapping its columns. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { id } = await params;
  const run = await prisma.importRun.findFirst({
    where: { id, dataSource: { organisationId: manager.organisationId } },
    select: { id: true, status: true, dataSourceId: true, metadata: true, dataSource: { select: { name: true } } },
  });
  if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const problem = await restartProblem(run);
  if (problem) return NextResponse.json({ error: problem }, { status: 409 });
  if (!(await importQueueReady())) return queueDownResponse();
  const restarted = await restartImport(run, manager.organisationId).catch(queueFailure);
  if (restarted instanceof NextResponse) return restarted;
  if (!restarted) {
    return NextResponse.json({ error: 'This import has already been started again.' }, { status: 409 });
  }

  await audit(manager, 'import.restart', { type: 'import', id, label: run.dataSource.name });
  return NextResponse.json({ ok: true });
}
