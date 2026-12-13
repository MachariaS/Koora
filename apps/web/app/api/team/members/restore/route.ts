import { NextRequest, NextResponse } from 'next/server';
import { memberRestoreSchema, restoreMember } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';

/** Puts a removed member back with their old role (undo for a removal). */
export async function POST(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, memberRestoreSchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json(await restoreMember(user, parsed.data.userId, parsed.data.role));
  } catch (err) {
    return teamErrorResponse(err);
  }
}
