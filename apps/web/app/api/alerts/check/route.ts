import { NextResponse } from 'next/server';
import { checkAlerts } from '@koora/agent';
import { prisma } from '@koora/db';
import { requireEditor } from '@/lib/agent/session';

export const maxDuration = 60;

const PAUSE_MS = 60_000;

/** Checks the organisation's dashboards now rather than tonight (A1), at most once a minute. */
export async function POST() {
  const user = await requireEditor();
  if (user instanceof NextResponse) return user;
  const { organisationId } = user;
  const settings = await prisma.alertSettings.findUnique({ where: { organisationId }, select: { lastCheckedAt: true } });
  if (settings?.lastCheckedAt && Date.now() - settings.lastCheckedAt.getTime() < PAUSE_MS) {
    return NextResponse.json({ error: 'Koora checked less than a minute ago. Try again in a moment.' }, { status: 429 });
  }
  return NextResponse.json({ check: await checkAlerts(organisationId) });
}
