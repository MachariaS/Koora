import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { fileDeleted } from '@/lib/imports';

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
      _count: { select: { employees: true, importRuns: true } },
      fieldMappings: {
        select: { id: true, sourceField: true, canonicalField: true, confidence: true, confirmedByUser: true },
        orderBy: { sourceField: 'asc' },
      },
      // Only to tell whether an upload's file is still kept (F3.9); never sent.
      importRuns: { orderBy: { createdAt: 'desc' }, take: 1, select: { metadata: true } },
    },
  });

  return NextResponse.json(
    sources.map(({ importRuns, ...source }) => ({
      ...source,
      fileExpired: source.kind === 'CSV' && importRuns.length > 0 && fileDeleted(importRuns[0].metadata),
    })),
  );
}
