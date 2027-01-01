import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { canEdit } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { layoutConfigSchema, parseBody } from '@/lib/validation';
import { createJourney } from '@/lib/cardSets';
import { JOURNEY_TEMPLATE } from '@/lib/widgets/templates';
import { audit } from '@/lib/audit';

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
    select: { id: true, organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }
  if (!canEdit(user.role)) return viewerForbidden();

  const parsed = await parseBody(
    request,
    z
      .object({
        name: z.string().trim().min(1, 'name is required.'),
        layoutConfig: layoutConfigSchema.optional(),
        /** A dashboard built here, from what the organisation has (F5). */
        template: z.literal(JOURNEY_TEMPLATE).optional(),
      })
      .refine((b) => Boolean(b.layoutConfig) !== Boolean(b.template), 'Send a layout or a template.'),
  );
  if ('error' in parsed) return parsed.error;
  const body = parsed.data;

  if (body.template) {
    const made = await createJourney({ id: user.id, organisationId: user.organisationId, role: user.role }, body.name);
    if (!made) return NextResponse.json({ error: 'There is nothing in Koora for this dashboard to show yet. Import your people first.' }, { status: 422 });
    return NextResponse.json({ layout: made.dashboard, leftOut: made.leftOut });
  }

  const layout = await prisma.dashboardLayout.create({
    data: {
      organisationId: user.organisationId,
      createdByUserId: user.id,
      name: body.name,
      isDefault: false,
      layoutConfig: body.layoutConfig as object,
    },
  });

  await audit({ id: user.id, organisationId: user.organisationId }, 'dashboard.create', {
    type: 'dashboard',
    id: layout.id,
    label: layout.name,
  });
  return NextResponse.json({ layout });
}
