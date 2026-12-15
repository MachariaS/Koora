import { NextRequest, NextResponse } from 'next/server';
import { changeMemberRole, memberUpdateSchema, removeMember } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Changes a member's role; the response carries the old role so it can be put back. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, memberUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const result = await changeMemberRole(user, id, parsed.data.role);
    await audit(user, 'team.role_change', { type: 'member', id, label: result.member.name ?? result.member.email }, {
      from: result.previousRole,
      to: result.member.role,
    });
    return NextResponse.json(result);
  } catch (err) {
    return teamErrorResponse(err);
  }
}

/** Removes a member from the organisation. POST /api/team/members/restore undoes it. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const result = await removeMember(user, id);
    await audit(user, 'team.remove', { type: 'member', id, label: result.member.name ?? result.member.email }, {
      role: result.member.role,
    });
    return NextResponse.json(result);
  } catch (err) {
    return teamErrorResponse(err);
  }
}
