import { NextResponse } from 'next/server';
import { getOrgThread } from '@koora/agent';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';

/** One help thread, without Koora's internal notes (O7). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    return NextResponse.json({ thread: await getOrgThread(user, id) });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
