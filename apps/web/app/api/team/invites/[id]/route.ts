import { NextRequest, NextResponse } from 'next/server';
import { inviteUpdateSchema, setInviteRevoked } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Revokes a waiting invite, or brings a revoked one back. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, inviteUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const invite = await setInviteRevoked(user, id, parsed.data.revoked);
    await audit(user, invite.revoked ? 'team.invite_revoke' : 'team.invite_restore', {
      type: 'invite',
      id,
      label: invite.email,
    });
    return NextResponse.json({ invite });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
