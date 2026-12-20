import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { fileDeleted } from '@/lib/imports';
import { sheetImportOf, sheetRunWhere } from '@/lib/sheetSources';

export async function GET() {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json([], { status: 200 });
  }

  const sources = await prisma.dataSource.findMany({
    where: { organisationId: user.organisationId },
    orderBy: { createdAt: 'desc' },
    // Never send credentials to the browser: select only what the page shows.
    select: {
      id: true,
      name: true,
      kind: true,
      status: true,
      lastSyncedAt: true,
      createdAt: true,
      syncFrequency: true,
      syncDayOfWeek: true,
      syncHour: true,
      nextSyncAt: true,
      lastSyncAttemptAt: true,
      lastSyncError: true,
      syncFailureCount: true,
      _count: { select: { employees: true, importRuns: true, datasetRows: true } },
      fieldMappings: {
        select: { id: true, sourceField: true, canonicalField: true, confidence: true, confirmedByUser: true },
        orderBy: { sourceField: 'asc' },
      },
      // The dataset its rows went to, when they are not people.
      datasetRows: { take: 1, select: { dataset: { select: { name: true } } } },
      // Only to tell whether an upload's file is still kept (F3.9); never sent.
      importRuns: { orderBy: { createdAt: 'desc' }, take: 1, select: { metadata: true } },
    },
  });

  // Spreadsheet tabs and Airtable tables chosen as other data, newest import first.
  const sheetRuns = await prisma.importRun.findMany({
    where: { dataSource: { organisationId: user.organisationId }, ...sheetRunWhere },
    orderBy: { createdAt: 'desc' },
    select: { id: true, dataSourceId: true, status: true, metadata: true },
  });

  return NextResponse.json(
    sources.map(({ importRuns, datasetRows, ...source }) => ({
      ...source,
      datasetName: datasetRows[0]?.dataset.name ?? null,
      sheetImport: sheetImportOf(
        sheetRuns.find((r) => r.dataSourceId === source.id),
        source.fieldMappings.some((m) => m.confirmedByUser),
      ),
      fileExpired: source.kind === 'CSV' && importRuns.length > 0 && fileDeleted(importRuns[0].metadata),
    })),
  );
}
