import { NextRequest, NextResponse } from 'next/server';
import { fieldAccessSchema, setFieldRestricted } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';

/** Marks a custom field or dataset column restricted, or lifts it. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, fieldAccessSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    return NextResponse.json({ field: await setFieldRestricted(user, id, parsed.data.restricted) });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
