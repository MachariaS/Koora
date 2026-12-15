import { NextRequest, NextResponse } from 'next/server';
import { SUPPORT_DURATIONS, grantSupportAccess, supportAccessState, supportGrantSchema } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/**
 * Support access (O6): Owners and Admins see the live grant, past grants and
 * open requests from Koora Support, and give access.
 */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const state = await supportAccessState(user.organisationId);
  return NextResponse.json({ ...state, role: user.role, durations: Object.keys(SUPPORT_DURATIONS) });
}

export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, supportGrantSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const grant = await grantSupportAccess(user, parsed.data);
    await audit(user, 'support.grant', { type: 'grant', id: grant.id }, {
      scope: parsed.data.scope,
      duration: parsed.data.duration,
      includeRestricted: parsed.data.includeRestricted,
    });
    return NextResponse.json({ grant }, { status: 201 });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
