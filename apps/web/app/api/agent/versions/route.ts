import { NextRequest, NextResponse } from 'next/server';
import { listVersions } from '@koora/agent';
import { requireOrgUser } from '@/lib/agent/session';

/** GET /api/agent/versions?layoutId=… — the dashboard's agent change history. */
export async function GET(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const layoutId = request.nextUrl.searchParams.get('layoutId');
  if (!layoutId) return NextResponse.json({ versions: [] });
  return NextResponse.json({ versions: await listVersions(user.organisationId, layoutId) });
}
