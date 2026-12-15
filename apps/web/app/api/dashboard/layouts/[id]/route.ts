import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { parseBody } from '@/lib/validation';
import { audit } from '@/lib/audit';
import { canEdit } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';

async function loadOwnedLayout(layoutId: string, clerkId: string) {
  const [user, layout] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true, role: true } }),
    prisma.dashboardLayout.findUnique({ where: { id: layoutId } }),
  ]);

  if (!layout || !user || layout.organisationId !== user.organisationId || layout.createdByUserId !== user.id) {
    return null;
  }
  return { layout, actor: { id: user.id, organisationId: layout.organisationId }, canEdit: canEdit(user.role) };
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const owned = await loadOwnedLayout(id, clerkId);
  if (!owned) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (!owned.canEdit) return viewerForbidden();

  const parsed = await parseBody(
    request,
    z.object({ name: z.string().trim().min(1, 'name is required.') }),
  );
  if ('error' in parsed) return parsed.error;

  const updated = await prisma.dashboardLayout.update({
    where: { id },
    data: { name: parsed.data.name },
  });
  await audit(
    owned.actor,
    'dashboard.rename',
    { type: 'dashboard', id, label: updated.name },
    { from: owned.layout.name },
  );

  return NextResponse.json({ layout: updated });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const owned = await loadOwnedLayout(id, clerkId);
  if (!owned) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (!owned.canEdit) return viewerForbidden();

  await prisma.dashboardLayout.delete({ where: { id } });
  await audit(owned.actor, 'dashboard.delete', { type: 'dashboard', id, label: owned.layout.name });

  return NextResponse.json({ ok: true });
}
