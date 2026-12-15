import { NextResponse } from 'next/server';
import { restoreSupportAccess } from '@koora/agent';
import { requireManager, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Undoes a revoke while the grant's end is still ahead (O6). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const grant = await restoreSupportAccess(user, id);
    await audit(user, 'support.restore', { type: 'grant', id }, { scope: grant.scope });
    return NextResponse.json({ grant });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
