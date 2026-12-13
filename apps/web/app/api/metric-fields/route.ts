import { NextResponse } from 'next/server';
import { getCustomMetricFields } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';

/** The caller organisation's custom metric fields (F3.1), for the card builder. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ fields: await getCustomMetricFields(user.organisationId) });
}
