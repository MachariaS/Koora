import { NextRequest, NextResponse } from 'next/server';
import { INVITE_DAYS, extendInvite, recordAdminAction } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { sendInviteEmail } from '@/lib/invite-email';
import { requirePlatformUser } from '@/lib/platform';
import { SITE_URL } from '@/lib/site';

/**
 * Sends a waiting invite again with a fresh seven days (O5). The invite stays
 * from the organisation's own person, and the link points at the app, not the
 * console's host.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  try {
    const invite = await extendInvite(id, INVITE_DAYS);
    const sent = await sendInviteEmail({ url: SITE_URL }, invite.organisationId, {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      invitedBy: invite.invitedBy?.name ?? invite.invitedBy?.email ?? null,
      expiresAt: invite.expiresAt.toISOString(),
      revoked: false,
    });
    await recordAdminAction(staff, 'invite.resend', {
      organisationId: invite.organisationId,
      target: { type: 'invite', id: invite.id, label: invite.email },
      details: { emailed: sent.emailed },
    });
    return NextResponse.json({ expiresAt: invite.expiresAt, emailed: sent.emailed });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
