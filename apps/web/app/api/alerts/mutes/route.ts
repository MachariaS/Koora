import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { muteAlert, muteCard, unmute } from '@koora/agent';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';
import { alertCardSchema, parseBody } from '@/lib/validation';

const postSchema = z.union([
  z.object({ card: alertCardSchema, muted: z.boolean() }).strict(),
  z.object({ alert: z.string().min(1).max(100), muted: z.boolean() }).strict(),
  z.object({ key: z.string().min(1).max(500), muted: z.literal(false) }).strict(),
], { errorMap: () => ({ message: 'Send a card, an alert or a key, and whether it is muted.' }) });

/** Mutes what a card or an alert is about, for the signed-in person alone (A1), or brings it back. */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, postSchema);
  if ('error' in parsed) return parsed.error;
  const body = parsed.data;
  try {
    if ('key' in body) {
      await unmute(user, body.key);
      return NextResponse.json({ muted: false });
    }
    const labels = 'card' in body ? await muteCard(user, body.card, body.muted) : await muteAlert(user, body.alert, body.muted);
    return NextResponse.json({ muted: body.muted, labels });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
