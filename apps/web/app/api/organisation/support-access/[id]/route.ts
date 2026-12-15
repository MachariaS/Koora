import { NextResponse } from 'next/server';
import { revokeSupportAccess } from '@koora/agent';
import { requireManager, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Ends Koora Support's access now (O6). Undo with …/restore. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const grant = await revokeSupportAccess(user, id);
    await audit(user, 'support.revoke', { type: 'grant', id }, { scope: grant.scope });
    return NextResponse.json({ grant });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
