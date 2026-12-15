import { NextRequest, NextResponse } from 'next/server';
import { createSavedReply, savedReplySchema } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { parseBody } from '@/lib/validation';

/** Saves a reply staff can drop into any thread (O7). */
export async function POST(request: NextRequest) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const parsed = await parseBody(request, savedReplySchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json({ reply: await createSavedReply(staff, parsed.data) }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
