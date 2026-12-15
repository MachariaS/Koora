import { NextRequest, NextResponse } from 'next/server';
import { canManage, inviteMember, inviteSchema, listTeam } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { emailConfigured } from '@/lib/email';
import { sendInviteEmail } from '@/lib/invite-email';

/** The team (F3.6): members, waiting invites, any ownership offer (O3), and what the caller may change. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const team = await listTeam(user.organisationId);
  return NextResponse.json({
    ...team,
    me: { id: user.id, role: user.role },
    canManage: canManage(user.role),
    emailConfigured: emailConfigured(),
  });
}

/**
 * Invites someone by email. They join at first sign-in with that verified
 * address. The response carries the sign-up link, so it can be shared by hand
 * when email is not set up.
 */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, inviteSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const { invite, created } = await inviteMember(user, parsed.data);
    await audit(user, 'team.invite', { type: 'invite', id: invite.id, label: invite.email }, {
      role: invite.role,
      renewed: !created,
    });
    const sent = await sendInviteEmail(request, user.organisationId, invite);
    return NextResponse.json({ invite, created, ...sent }, { status: created ? 201 : 200 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
