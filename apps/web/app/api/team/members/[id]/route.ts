import { NextRequest, NextResponse } from 'next/server';
import { changeMemberRole, memberUpdateSchema, removeMember } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';

/** Changes a member's role; the response carries the old role so it can be put back. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, memberUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    return NextResponse.json(await changeMemberRole(user, id, parsed.data.role));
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
    return NextResponse.json(await removeMember(user, id));
  } catch (err) {
    return teamErrorResponse(err);
  }
}
