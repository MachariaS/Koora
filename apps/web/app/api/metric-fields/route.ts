import { NextResponse } from 'next/server';
import { BUILTIN_DIMENSION_LINKS, accessForRole, getCustomMetricFields, visibleFields } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';

/**
 * The caller organisation's custom metric fields (F3.1), for the card builder,
 * with the built-in fields that carry a shared dimension (F3.3). Members do
 * not get restricted fields (F3.6); `canSeeRestricted` tells the builder
 * whether to offer the built-in ones.
 */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const access = accessForRole(user.role);
  return NextResponse.json({
    fields: visibleFields(await getCustomMetricFields(user.organisationId), access),
    builtinDimensions: BUILTIN_DIMENSION_LINKS,
    canSeeRestricted: access.restricted,
  });
}
