import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { ROLE_LABELS, canManage, inviteMember, inviteSchema, listTeam } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { emailConfigured, escapeHtml, sendEmail } from '@/lib/email';

/** The team (F3.6): members, waiting invites, and what the caller may change. */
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
    const signUpUrl = new URL('/sign-up', request.url).toString();
    const org = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } });
    const orgName = org?.name ?? 'a Koora organisation';
    const role = ROLE_LABELS[invite.role];
    const email = await sendEmail({
      to: [invite.email],
      subject: `You're invited to ${orgName} on Koora`,
      text: `You've been invited to join ${orgName} on Koora as ${role}.\n\nSign up with this email address to join: ${signUpUrl}\n\nAlready use Koora with this address? Sign in and choose Join in the organisation menu at the top.\n\nThe invite lasts 14 days.`,
      html: `<p>You've been invited to join <strong>${escapeHtml(orgName)}</strong> on Koora as ${role}.</p><p><a href="${escapeHtml(signUpUrl)}">Sign up with this email address</a> to join.</p><p>Already use Koora with this address? Sign in and choose Join in the organisation menu at the top.</p><p>The invite lasts 14 days.</p>`,
    });
    return NextResponse.json({ invite, created, emailed: email.sent, signUpUrl }, { status: created ? 201 : 200 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
