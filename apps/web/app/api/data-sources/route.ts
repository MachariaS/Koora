import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';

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
    },
  });

  return NextResponse.json(sources);
}
