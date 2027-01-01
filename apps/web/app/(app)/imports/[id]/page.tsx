import { auth } from '@clerk/nextjs/server';
import { redirect, notFound } from 'next/navigation';
import { prisma, type CleanupSummary } from '@koora/db';
import { restartProblem } from '@/lib/imports';
import { BackToImports } from './BackToImports';
import { ImportStatusClient } from './ImportStatusClient';

export default async function ImportStatusPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');

  const { id: importRunId } = await params;

  const [user, importRun] = await Promise.all([
    prisma.user.findUnique({
      where: { clerkId: userId },
      select: { organisationId: true, role: true },
    }),
    prisma.importRun.findUnique({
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
        createdAt: true,
        metadata: true,
        dataSource: { select: { organisationId: true, name: true } },
      },
    }),
  ]);

  if (!importRun || importRun.dataSource.organisationId !== user?.organisationId) {
    notFound();
  }

  const meta = (importRun.metadata ?? {}) as {
    fileName?: string;
    cleanup?: Partial<CleanupSummary>;
    linkProblems?: string[];
    datasetTarget?: { datasetId: string };
  };

  return (
    <main className="space-y-8">
      <section>
        <BackToImports />
        <h2 className="mt-3 text-2xl font-semibold text-white">Import status</h2>
        <p className="mt-2 text-neutral-400">
          {meta.fileName ?? importRun.dataSource.name}
        </p>
      </section>

      <ImportStatusClient
        importRunId={importRunId}
        isManager={user.role === 'OWNER' || user.role === 'ADMIN'}
        datasetId={meta.datasetTarget?.datasetId ?? null}
        initial={{
          status: importRun.status,
          rowsTotal: importRun.rowsTotal,
          rowsProcessed: importRun.rowsProcessed,
          rowsFailed: importRun.rowsFailed,
          errorLog: importRun.errorLog,
          completedAt: importRun.completedAt?.toISOString() ?? null,
          cleanup: meta.cleanup ?? null,
          linkProblems: meta.linkProblems ?? [],
          restartProblem: importRun.status === 'FAILED' ? await restartProblem(importRun) : null,
        }}
      />
    </main>
  );
}
