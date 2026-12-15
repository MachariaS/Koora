import { NextRequest, NextResponse } from 'next/server';
import { memberRestoreSchema, restoreMember } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Puts a removed member back with their old role (undo for a removal). */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, memberRestoreSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const result = await restoreMember(user, parsed.data.userId, parsed.data.role);
    await audit(user, 'team.restore', {
      type: 'member',
      id: result.member.id,
      label: result.member.name ?? result.member.email,
    }, { role: result.member.role });
    return NextResponse.json(result);
  } catch (err) {
    return teamErrorResponse(err);
  }
}
