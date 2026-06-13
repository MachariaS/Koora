import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id: dataSourceId } = await params;

  const [user, dataSource] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id: dataSourceId }, select: { organisationId: true } }),
  ]);

  if (!dataSource || dataSource.organisationId !== user?.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  // Cascade deletes handle FieldMappings and ImportRuns via schema onDelete: Cascade
  await prisma.dataSource.delete({ where: { id: dataSourceId } });

  return NextResponse.json({ ok: true });
}
