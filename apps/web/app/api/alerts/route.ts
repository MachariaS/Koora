import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { countNewAlerts, markAlertsSeen, setAlertEmails } from '@koora/agent';
import { requireOrgUser } from '@/lib/agent/session';
import { parseBody } from '@/lib/validation';

/** How many alerts came since the signed-in person last looked (A1), for the bell. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ new: await countNewAlerts(user) });
}

const patchSchema = z.union([z.object({ seenAt: z.string().datetime() }).strict(), z.object({ emails: z.boolean() }).strict()], {
  errorMap: () => ({ message: 'Send seenAt or emails.' }),
});

/** What is the person's own: which alerts they have seen, and whether new ones are emailed to them. */
export async function PATCH(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, patchSchema);
  if ('error' in parsed) return parsed.error;
  if ('seenAt' in parsed.data) {
    // Up to when the page was read: an alert raised since then is still new. Never a time to come.
    const at = new Date(Math.min(Date.parse(parsed.data.seenAt), Date.now()));
    await markAlertsSeen(user, at);
    return NextResponse.json({ seenAt: at.toISOString() });
  }
  const { emails } = parsed.data;
  if (!(await setAlertEmails(user, emails))) return NextResponse.json({ error: 'You no longer belong to this organisation.' }, { status: 404 });
  return NextResponse.json({ emails });
}
