import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { LayoutConfig } from '@koora/agent';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { getSetup, hideSetup, openedDashboard } from '@/lib/setup';
import { parseBody } from '@/lib/validation';

/**
 * Where setup stands (F6), for Owners and Admins. With `layout`, the dashboard
 * on screen was drawn after the data came in, so it can be the first one seen;
 * an empty `layout` is a dashboard that was never saved.
 */
export async function GET(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;

  const id = request.nextUrl.searchParams.get('layout');
  if (id === null) return NextResponse.json(await getSetup(user));
  const layout = id ? await prisma.dashboardLayout.findFirst({ where: { id, organisationId: user.organisationId }, select: { layoutConfig: true } }) : null;
  const open = await openedDashboard(user.organisationId, (layout?.layoutConfig as unknown as LayoutConfig | undefined)?.widgets ?? []);
  return NextResponse.json(await getSetup(user, open));
}

/** Hides the checklist for the signed-in person, or brings it back. */
export async function PATCH(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;

  const parsed = await parseBody(request, z.object({ hidden: z.boolean() }).strict());
  if ('error' in parsed) return parsed.error;
  if (!(await hideSetup(user, parsed.data.hidden))) return NextResponse.json({ error: 'You no longer belong to this organisation.' }, { status: 404 });
  return NextResponse.json({ hidden: parsed.data.hidden });
}
