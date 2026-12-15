import { NextRequest, NextResponse } from 'next/server';
import { resendInvite } from '@koora/agent';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { sendInviteEmail } from '@/lib/invite-email';

/** Sends a waiting invite again with a fresh seven days (O3). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const invite = await resendInvite(user, id);
    await audit(user, 'team.invite_resend', { type: 'invite', id, label: invite.email });
    const sent = await sendInviteEmail(request, user.organisationId, invite);
    return NextResponse.json({ invite, ...sent });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
