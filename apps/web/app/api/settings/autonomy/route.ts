import { NextRequest, NextResponse } from 'next/server';
import { autonomyUpdateSchema, getAutonomy, updateAutonomy } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';

/** The caller's autonomy level, and the organisation default and maximum. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  try {
    const settings = await getAutonomy(user.organisationId, user.id);
    return NextResponse.json({
      ...settings,
      canManageOrg: user.role !== 'MEMBER',
    });
  } catch (err) {
    return versionErrorResponse(err);
  }
}

/** Members set their own level; owners and admins also set the org default and maximum. */
export async function PATCH(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, autonomyUpdateSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const settings = await updateAutonomy(
      { organisationId: user.organisationId, userId: user.id, role: user.role },
      parsed.data,
    );
    return NextResponse.json({
      ...settings,
      canManageOrg: user.role !== 'MEMBER',
    });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
