import { NextRequest, NextResponse } from 'next/server';
import { createThread, listOrgThreads, threadCreateSchema } from '@koora/agent';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { notifySupportInbox, parseScreenshot, saveScreenshot } from '@/lib/support';
import { parseBody } from '@/lib/validation';

/**
 * Help threads (O7). Everyone in the organisation can ask Koora Support;
 * Owners and Admins see every thread, others their own.
 */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ threads: await listOrgThreads(user) });
}

export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, threadCreateSchema);
  if ('error' in parsed) return parsed.error;
  const { screenshot, ...input } = parsed.data;
  let screenshotKey: string | null = null;
  if (screenshot) {
    const shot = parseScreenshot(screenshot);
    if ('error' in shot) return NextResponse.json({ error: shot.error }, { status: 422 });
    screenshotKey = await saveScreenshot(user.organisationId, shot);
  }
  try {
    const { thread, organisationName, authorName } = await createThread(user, input, screenshotKey);
    await notifySupportInbox({ organisationName, subject: thread.subject, author: authorName, message: input.message, threadId: thread.id });
    return NextResponse.json({ thread: { id: thread.id } }, { status: 201 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
