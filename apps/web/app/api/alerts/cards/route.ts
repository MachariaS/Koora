import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { alertStates } from '@koora/agent';
import { requireOrgUser } from '@/lib/agent/session';
import { alertCardSchema, parseBody } from '@/lib/validation';

const postSchema = z.object({ cards: z.array(alertCardSchema.extend({ id: z.string().min(1).max(200) })).max(200) }).strict();

/** Whether each card on a dashboard can raise alerts, and whether the signed-in person muted it (A1). */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, postSchema);
  if ('error' in parsed) return parsed.error;
  return NextResponse.json({ states: await alertStates(user, parsed.data.cards) });
}
