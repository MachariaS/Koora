import { NextRequest, NextResponse } from 'next/server';
import { inviteUpdateSchema, setInviteRevoked } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';

/** Revokes a waiting invite, or brings a revoked one back. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, inviteUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    return NextResponse.json({ invite: await setInviteRevoked(user, id, parsed.data.revoked) });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
