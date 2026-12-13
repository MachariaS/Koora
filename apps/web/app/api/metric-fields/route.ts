import { NextResponse } from 'next/server';
import { BUILTIN_DIMENSION_LINKS, getCustomMetricFields } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';

/**
 * The caller organisation's custom metric fields (F3.1), for the card builder,
 * with the built-in fields that carry a shared dimension (F3.3).
 */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({
    fields: await getCustomMetricFields(user.organisationId),
    builtinDimensions: BUILTIN_DIMENSION_LINKS,
  });
}
