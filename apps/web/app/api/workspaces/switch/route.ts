import { NextRequest, NextResponse } from 'next/server';
import { prisma, switchOrganisation } from '@koora/db';
import { switchOrganisationSchema } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser } from '@/lib/agent/session';

/**
 * Switches the organisation the caller works in (F4.2). Only to one they
 * belong to; the previous one is returned so the switch can be undone.
 */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, switchOrganisationSchema);
  if ('error' in parsed) return parsed.error;
  const role = await switchOrganisation(prisma, user.id, parsed.data.organisationId);
  if (!role) return NextResponse.json({ error: 'Organisation not found.' }, { status: 404 });
  return NextResponse.json({ organisationId: parsed.data.organisationId, role, previousOrganisationId: user.organisationId });
}
