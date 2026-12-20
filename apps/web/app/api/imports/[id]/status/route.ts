import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { restartProblem } from '@/lib/imports';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: importRunId } = await params;

  const importRun = await prisma.importRun.findUnique({
    where: { id: importRunId },
    select: {
      id: true,
      dataSourceId: true,
      status: true,
      rowsTotal: true,
      rowsProcessed: true,
      rowsFailed: true,
      errorLog: true,
      completedAt: true,
      metadata: true,
      dataSource: { select: { organisationId: true, name: true } },
    },
  });
  if (!importRun) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const user = await prisma.user.findUnique({
    where: { clerkId: userId },
    select: { organisationId: true },
  });
  if (user?.organisationId !== importRun.dataSource.organisationId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Only what the status page shows: the rest of the metadata holds sample rows.
  const { metadata, dataSourceId: _source, dataSource: _owner, ...run } = importRun;
  const meta = (metadata ?? {}) as { cleanup?: unknown; linkProblems?: unknown };
  return NextResponse.json({
    ...run,
    cleanup: meta.cleanup ?? null,
    linkProblems: meta.linkProblems ?? [],
    restartProblem: run.status === 'FAILED' ? await restartProblem(importRun) : null,
  });
}
