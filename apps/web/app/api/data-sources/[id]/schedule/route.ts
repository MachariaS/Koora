import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { isSyncableKind, nextSyncTime } from '@koora/connectors';
import { parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const scheduleSchema = z.object({
  frequency: z.enum(['MANUAL', 'DAILY', 'WEEKLY']),
  dayOfWeek: z.number().int().min(0).max(6).default(1),
  hour: z.number().int().min(0).max(23).default(2),
});

/** Sets how often a connected source syncs on its own (F2.7). */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, scheduleSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;

  const source = await prisma.dataSource.findUnique({ where: { id }, select: { organisationId: true, kind: true, name: true } });
  if (!source || source.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }
  const { frequency, dayOfWeek, hour } = parsed.data;
  if (frequency !== 'MANUAL' && !isSyncableKind(source.kind)) {
    return NextResponse.json({ error: 'Only connected sources can sync on a schedule. Upload a new file instead.' }, { status: 400 });
  }

  const saved = await prisma.dataSource.update({
    where: { id },
    data: {
      syncFrequency: frequency,
      syncDayOfWeek: dayOfWeek,
      syncHour: hour,
      nextSyncAt: nextSyncTime({ frequency, dayOfWeek, hour }, new Date()),
    },
    select: { id: true, syncFrequency: true, syncDayOfWeek: true, syncHour: true, nextSyncAt: true },
  });
  await audit(user, 'source.schedule', { type: 'source', id, label: source.name }, { frequency, dayOfWeek, hour });
  return NextResponse.json(saved);
}
