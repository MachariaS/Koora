import { NextResponse } from 'next/server';
import { getDataQuality } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';

/** Data quality issues in the caller's organisation (F2.8). Lists names: never sent to the AI. */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ report: await getDataQuality(user.organisationId) });
}
