import { NextResponse } from 'next/server';
import { getDataQuality } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';

/** Data quality issues in the caller's organisation (F2.8). Lists names: never sent to the AI. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ report: await getDataQuality(user.organisationId) });
}
