import { NextRequest, NextResponse } from 'next/server';
import { customerReply, customerReplySchema } from '@koora/agent';
import { prisma } from '@koora/db';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { notifySupportInbox } from '@/lib/support';
import { parseBody } from '@/lib/validation';

/** A reply from the organisation; reopens the thread (O7). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const parsed = await parseBody(request, customerReplySchema);
  if ('error' in parsed) return parsed.error;
  try {
    const { message, subject } = await customerReply(user, id, parsed.data.message);
    const org = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } });
    await notifySupportInbox({
      organisationName: org?.name ?? 'Organisation',
      subject,
      author: message.authorName,
      message: message.body,
      threadId: id,
    });
    return NextResponse.json({ message }, { status: 201 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
