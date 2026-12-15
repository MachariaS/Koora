import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setAnnouncementEnd } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

const endSchema = z.object({ endsAt: z.coerce.date().or(z.literal('now')) }).strict();

/** Ends a banner now, or puts back the end it had (undo) (O5). */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, endSchema);
  if ('error' in parsed) return parsed.error;
  const endsAt = parsed.data.endsAt === 'now' ? new Date() : parsed.data.endsAt;
  try {
    const { previous } = await setAnnouncementEnd(id, endsAt);
    return NextResponse.json({ previous, endsAt });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
