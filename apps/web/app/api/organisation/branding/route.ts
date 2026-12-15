import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { brandingSchema, setBranding } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** The organisation's report branding (F4.2), and the clients it manages. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const org = await prisma.organisation.findUnique({
    where: { id: user.organisationId },
    select: { name: true, brandLogoUrl: true, managedBy: { select: { name: true } }, clients: { select: { name: true }, orderBy: { name: 'asc' } } },
  });
  if (!org) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return NextResponse.json({
    name: org.name,
    brandLogoUrl: org.brandLogoUrl,
    managedBy: org.managedBy?.name ?? null,
    clients: org.clients.map((c) => c.name),
  });
}

/** Sets or clears the logo. Returns the previous one, for undo. */
export async function PATCH(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, brandingSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const result = await setBranding(user, parsed.data);
    await audit(user, 'org.branding', undefined, { logo: result.brandLogoUrl ? 'set' : 'removed' });
    return NextResponse.json(result);
  } catch (err) {
    return teamErrorResponse(err);
  }
}
