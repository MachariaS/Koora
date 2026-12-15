import { NextRequest, NextResponse } from 'next/server';
import { staffReply, staffReplySchema } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { requirePlatformUser } from '@/lib/platform';
import { emailStaffReply } from '@/lib/support';
import { parseBody } from '@/lib/validation';

/**
 * A staff reply, emailed to the person who asked and shown in the app, or an
 * internal note that only staff see (O7).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, staffReplySchema);
  if ('error' in parsed) return parsed.error;
  try {
    const result = await staffReply(staff, id, parsed.data);
    let emailed = false;
    if (result.recipient) {
      emailed = (
        await emailStaffReply({
          to: result.recipient,
          subject: result.subject,
          organisationName: result.organisationName,
          message: parsed.data.message,
          threadId: id,
        })
      ).sent;
    }
    return NextResponse.json({ message: result.message, status: result.status, emailed }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
