import { NextRequest, NextResponse } from 'next/server';
import { clerkClient } from '@clerk/nextjs/server';
import { prisma } from '@koora/db';
import { recordAdminAction } from '@koora/agent';
import { requirePlatformUser } from '@/lib/platform';

/**
 * Signs a person out everywhere (O5): ends every active Clerk session. Super
 * admins only. Signing in again still works; this is not a ban.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser({ superAdmin: true });
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const user = await prisma.user.findUnique({ where: { id }, select: { clerkId: true, email: true } });
  if (!user) return NextResponse.json({ error: 'Person not found.' }, { status: 404 });
  const clerk = await clerkClient();
  const { data: sessions } = await clerk.sessions.getSessionList({ userId: user.clerkId, status: 'active' });
  await Promise.all(sessions.map((s) => clerk.sessions.revokeSession(s.id)));
  await recordAdminAction(staff, 'user.sign_out', {
    target: { type: 'user', id, label: user.email },
    details: { sessions: sessions.length },
  });
  return NextResponse.json({ signedOut: sessions.length });
}
