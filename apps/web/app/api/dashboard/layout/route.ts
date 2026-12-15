import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { canEdit } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { layoutConfigSchema, parseBody } from '@/lib/validation';
import { audit } from '@/lib/audit';

export async function GET(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true },
  });
  if (!user?.organisationId) return NextResponse.json({ layout: null });

  const id = request.nextUrl.searchParams.get('id');
  if (id) {
    const layout = await prisma.dashboardLayout.findUnique({ where: { id } });
    if (layout && layout.organisationId === user.organisationId) {
      return NextResponse.json({ layout });
    }
    // Fall through to the default lookup if the requested layout doesn't
    // belong to this org (e.g. stale bookmark).
  }

  let layout = await prisma.dashboardLayout.findFirst({
    where: { createdByUserId: user.id, organisationId: user.organisationId },
    orderBy: { updatedAt: 'desc' },
  });
  if (!layout) {
    layout = await prisma.dashboardLayout.findFirst({
      where: { organisationId: user.organisationId, isDefault: true },
      orderBy: { updatedAt: 'desc' },
    });
  }

  return NextResponse.json({ layout });
}

export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }
  if (!canEdit(user.role)) return viewerForbidden();

  const parsed = await parseBody(
    request,
    // The canvas sends `id: null` until its first save creates the layout.
    z.object({ layoutConfig: layoutConfigSchema, id: z.string().min(1).nullish() }),
  );
  if ('error' in parsed) return parsed.error;
  const body = parsed.data;

  let layout;
  if (body.id) {
    // Verify the layout belongs to this user's org before updating
    const existing = await prisma.dashboardLayout.findUnique({
      where: { id: body.id },
      select: { organisationId: true, createdByUserId: true },
    });
    if (!existing || existing.organisationId !== user.organisationId) {
      return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    }
    layout = await prisma.dashboardLayout.update({
      where: { id: body.id },
      data: { layoutConfig: body.layoutConfig as object },
    });
  } else {
    const existing = await prisma.dashboardLayout.findFirst({
      where: { createdByUserId: user.id, organisationId: user.organisationId },
    });
    if (existing) {
      layout = await prisma.dashboardLayout.update({
        where: { id: existing.id },
        data: { layoutConfig: body.layoutConfig as object },
      });
    } else {
      layout = await prisma.dashboardLayout.create({
        data: {
          organisationId: user.organisationId,
          createdByUserId: user.id,
          name: 'My Dashboard',
          isDefault: false,
          layoutConfig: body.layoutConfig as object,
        },
      });
    }
  }

  // The canvas saves on every edit, so one entry per person and dashboard per 10 minutes.
  await audit(
    { id: user.id, organisationId: user.organisationId },
    'dashboard.update',
    { type: 'dashboard', id: layout.id, label: layout.name },
    undefined,
    { dedupeMinutes: 10 },
  );
  return NextResponse.json({ layout });
}
