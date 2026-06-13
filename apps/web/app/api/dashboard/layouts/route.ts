import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@talent-analytics/db';
import type { LayoutConfig } from '@/lib/widgets/registry';

export async function GET() {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true },
  });
  if (!user?.organisationId) return NextResponse.json({ layouts: [] });

  let layouts = await prisma.dashboardLayout.findMany({
    where: { createdByUserId: user.id, organisationId: user.organisationId },
    select: { id: true, name: true, isDefault: true, updatedAt: true },
    orderBy: { createdAt: 'asc' },
  });

  if (layouts.length === 0) {
    layouts = await prisma.dashboardLayout.findMany({
      where: { organisationId: user.organisationId, isDefault: true },
      select: { id: true, name: true, isDefault: true, updatedAt: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  return NextResponse.json({ layouts });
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

  const body = (await request.json()) as { name?: string; layoutConfig?: LayoutConfig };

  if (!body.name?.trim()) {
    return NextResponse.json({ error: 'name is required.' }, { status: 422 });
  }
  if (!body.layoutConfig || typeof body.layoutConfig !== 'object') {
    return NextResponse.json({ error: 'Invalid layoutConfig.' }, { status: 400 });
  }

  const layout = await prisma.dashboardLayout.create({
    data: {
      organisationId: user.organisationId,
      createdByUserId: user.id,
      name: body.name.trim(),
      isDefault: false,
      layoutConfig: body.layoutConfig as object,
    },
  });

  return NextResponse.json({ layout });
}
