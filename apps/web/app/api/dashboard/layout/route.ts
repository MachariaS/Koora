import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';
import type { LayoutConfig } from '@/lib/widgets/registry';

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
    select: { id: true, organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }

  const body = (await request.json()) as { layoutConfig: LayoutConfig; id?: string };

  if (!body.layoutConfig || typeof body.layoutConfig !== 'object') {
    return NextResponse.json({ error: 'Invalid layoutConfig.' }, { status: 400 });
  }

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

  return NextResponse.json({ layout });
}
