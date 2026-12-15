import { NextRequest, NextResponse } from 'next/server';
import { autonomyUpdateSchema, canManage, getAutonomy, updateAutonomy } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** The caller's autonomy level, and the organisation default and maximum. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  try {
    const settings = await getAutonomy(user.organisationId, user.id);
    return NextResponse.json({
      ...settings,
      canManageOrg: canManage(user.role),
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
    // A person's own level is theirs; only the organisation's limits are logged.
    const { orgDefault, orgMax } = parsed.data;
    if (orgDefault !== undefined || orgMax !== undefined) {
      await audit(user, 'org.autonomy', undefined, { orgDefault, orgMax });
    }
    return NextResponse.json({
      ...settings,
      canManageOrg: canManage(user.role),
    });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
