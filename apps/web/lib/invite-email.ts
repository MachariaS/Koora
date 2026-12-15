import { prisma } from '@koora/db';
import { INVITE_DAYS, ROLE_LABELS, type PendingInvite } from '@koora/agent';
import { escapeHtml, sendEmail } from '@/lib/email';

/**
 * Emails an invite (F3.6, resend O3). Returns whether it went, and the sign-up
 * link to share by hand when email is not set up.
 */
export async function sendInviteEmail(
  request: { url: string },
  organisationId: string,
  invite: PendingInvite,
): Promise<{ emailed: boolean; signUpUrl: string }> {
  const signUpUrl = new URL('/sign-up', request.url).toString();
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { name: true } });
  const orgName = org?.name ?? 'a Koora organisation';
  const role = ROLE_LABELS[invite.role];
  const lasts = `The invite lasts ${INVITE_DAYS} days.`;
  const email = await sendEmail({
    to: [invite.email],
    subject: `You're invited to ${orgName} on Koora`,
    text: `You've been invited to join ${orgName} on Koora as ${role}.\n\nSign up with this email address to join: ${signUpUrl}\n\nAlready use Koora with this address? Sign in and choose Join in the organisation menu at the top.\n\n${lasts}`,
    html: `<p>You've been invited to join <strong>${escapeHtml(orgName)}</strong> on Koora as ${role}.</p><p><a href="${escapeHtml(signUpUrl)}">Sign up with this email address</a> to join.</p><p>Already use Koora with this address? Sign in and choose Join in the organisation menu at the top.</p><p>${lasts}</p>`,
  });
  return { emailed: email.sent, signUpUrl };
}
