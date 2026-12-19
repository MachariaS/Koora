import { NextRequest, NextResponse } from 'next/server';
import { accessForRole, listFilterValues } from '@koora/analytics';
import { requireOrgUser } from '@/lib/agent/session';

/**
 * GET /api/filters?field=<key>&q=<search>
 * The values the caller's organisation holds in one filter field. A field the
 * caller may not see answers like one that does not exist.
 */
export async function GET(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const field = request.nextUrl.searchParams.get('field') ?? '';
  const search = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 200);
  const found = field && field.length <= 200 ? await listFilterValues(user.organisationId, field, accessForRole(user.role), search) : null;
  if (!found) return NextResponse.json({ error: 'This field cannot be used as a filter.' }, { status: 404 });
  return NextResponse.json(found);
}
