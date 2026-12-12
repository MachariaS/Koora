import { NextRequest, NextResponse } from 'next/server';
import { listOrgMetrics } from '@koora/agent';
import { requireOrgUser } from '@/lib/agent/session';

/** The organisation's approved metrics; archived ones too with ?archived=1. */
export async function GET(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const includeArchived = request.nextUrl.searchParams.get('archived') === '1';
  return NextResponse.json({ metrics: await listOrgMetrics(user.organisationId, { includeArchived }) });
}
