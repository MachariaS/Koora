import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';

async function loadOwnedLayout(layoutId: string, clerkId: string) {
  const [user, layout] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true } }),
    prisma.dashboardLayout.findUnique({ where: { id: layoutId } }),
  ]);

  if (!layout || !user || layout.organisationId !== user.organisationId || layout.createdByUserId !== user.id) {
    return null;
  }
  return layout;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const layout = await loadOwnedLayout(id, clerkId);
  if (!layout) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const body = (await request.json()) as { name?: string };
  if (!body.name?.trim()) {
    return NextResponse.json({ error: 'name is required.' }, { status: 422 });
  }

  const updated = await prisma.dashboardLayout.update({
    where: { id },
    data: { name: body.name.trim() },
  });

  return NextResponse.json({ layout: updated });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const layout = await loadOwnedLayout(id, clerkId);
  if (!layout) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  await prisma.dashboardLayout.delete({ where: { id } });

  return NextResponse.json({ ok: true });
}
