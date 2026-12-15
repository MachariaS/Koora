import { NextRequest, NextResponse } from 'next/server';
import { currentUser } from '@clerk/nextjs/server';
import { listMemberships, prisma } from '@koora/db';
import { canManage, createOrganisation, createOrganisationSchema, invitationsFor } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

async function verifiedEmails(): Promise<string[]> {
  const clerkUser = await currentUser();
  return (clerkUser?.emailAddresses ?? []).filter((e) => e.verification?.status === 'verified').map((e) => e.emailAddress);
}

/**
 * The organisations the caller belongs to, invites waiting for them, and
 * whether a new organisation would be managed from the current one (F4.2).
 */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const [organisations, invitations, current] = await Promise.all([
    listMemberships(prisma, user.id),
    invitationsFor(user.id, await verifiedEmails()),
    prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } }),
  ]);
  return NextResponse.json({
    organisations,
    invitations,
    current: { id: user.organisationId, name: current?.name ?? '', canManage: canManage(user.role) },
  });
}

/** Starts a new organisation with the caller as Owner and switches to it. */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, createOrganisationSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const organisation = await createOrganisation(user, parsed.data);
    const target = { type: 'organisation', id: organisation.id, label: organisation.name };
    await audit({ id: user.id, organisationId: organisation.id }, 'org.create', target);
    if (organisation.managedBy) await audit(user, 'org.client_create', target);
    return NextResponse.json({ organisation }, { status: 201 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
