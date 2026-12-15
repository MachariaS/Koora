import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@clerk/nextjs/server';
import { acceptInvitation } from '@koora/agent';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/**
 * Accepts an invite to another organisation (F4.2) and switches to it. The
 * invite must name one of the caller's verified email addresses.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const clerkUser = await currentUser();
  const verified = (clerkUser?.emailAddresses ?? [])
    .filter((e) => e.verification?.status === 'verified')
    .map((e) => e.emailAddress);
  try {
    const organisationId = await acceptInvitation(user.id, id, verified);
    await audit({ id: user.id, organisationId }, 'team.invite_accept', { type: 'invite', id });
    return NextResponse.json({ organisationId });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
