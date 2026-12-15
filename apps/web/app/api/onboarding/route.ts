import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { prisma, recordAudit } from '@koora/db';
import {
  TeamError,
  createOnboardedOrganisation,
  inviteMember,
  onboardingSchema,
  suggestedConnectors,
  templateForGoals,
} from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { DASHBOARD_TEMPLATES } from '@/lib/widgets/templates';
import { sendInviteEmail } from '@/lib/invite-email';

/**
 * Finishes the sign-up wizard (O1): creates the organisation with its profile,
 * contacts and preferences, makes the person its Owner, starts a dashboard
 * from what they want to see first, and sends the invites. Only for someone
 * with no organisation yet; people who arrive by invite never see the wizard.
 */
export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { clerkId }, select: { id: true, email: true } });
  if (!user) return NextResponse.json({ error: 'Sign in again to continue.' }, { status: 401 });

  const parsed = await parseBody(request, onboardingSchema);
  if ('error' in parsed) return parsed.error;
  const input = parsed.data;

  const templateKey = templateForGoals(input.context.goals);
  const template = DASHBOARD_TEMPLATES[templateKey];
  let org;
  try {
    org = await createOnboardedOrganisation(user.id, input, {
      name: template.label,
      layoutConfig: JSON.parse(JSON.stringify(template.build())),
    });
  } catch (err) {
    if (err instanceof TeamError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
  await recordAudit(prisma, {
    organisationId: org.id,
    userId: user.id,
    action: 'org.create',
    target: { type: 'organisation', id: org.id, label: org.name },
    details: { template: templateKey, invites: input.invites.length },
  });

  const owner = { id: user.id, organisationId: org.id, role: 'OWNER' as const };
  const invites: { email: string; emailed: boolean; error?: string }[] = [];
  for (const wanted of input.invites) {
    if (wanted.email === user.email.toLowerCase()) continue;
    try {
      const { invite, created } = await inviteMember(owner, wanted);
      await recordAudit(prisma, {
        organisationId: org.id,
        userId: user.id,
        action: 'team.invite',
        target: { type: 'invite', id: invite.id, label: invite.email },
        details: { role: invite.role, renewed: !created },
      });
      const sent = await sendInviteEmail(request, org.id, invite);
      invites.push({ email: invite.email, emailed: sent.emailed });
    } catch (err) {
      invites.push({ email: wanted.email, emailed: false, error: err instanceof TeamError ? err.message : 'Could not invite.' });
    }
  }

  return NextResponse.json(
    {
      organisationId: org.id,
      dashboardId: org.dashboardId,
      suggestedConnectors: suggestedConnectors(input.context.systemsUsed),
      invites,
    },
    { status: 201 },
  );
}
