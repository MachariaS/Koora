import { auth, currentUser } from '@clerk/nextjs/server';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { bootstrapSuperAdmin, decidePlatformAccess, hasPassedTwoFactor } from '@koora/agent';
import type { PlatformRole } from '@koora/db';
import { CONSOLE_COOKIE } from '@/lib/consoleSession';

export interface PlatformUser {
  id: string;
  email: string;
  name: string | null;
  platformRole: PlatformRole;
}

export type PlatformAccess =
  | { decision: 'allowed'; user: PlatformUser }
  /** Has a role but hasn't entered a code; `staff` may only set up or pass the second step. */
  | { decision: 'needs_two_factor'; user: null; staff: PlatformUser }
  | { decision: 'no_role'; user: null }
  | { decision: 'signed_out'; user: null };

/**
 * The signed-in Koora staff member (O4), checked on every console page and
 * API call: a platform role from the database, and an authenticator code entered
 * in this sign-in session. The first super admin comes from PLATFORM_ADMIN_EMAILS, once.
 */
export async function getPlatformAccess(): Promise<PlatformAccess> {
  const { userId: clerkId, sessionId } = await auth();
  if (!clerkId) return { decision: 'signed_out', user: null };
  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, email: true, name: true, platformRole: true },
  });
  if (!user) return { decision: 'no_role', user: null };

  let role = user.platformRole;
  if (role === 'NONE' && process.env.PLATFORM_ADMIN_EMAILS) {
    const verified = ((await currentUser())?.emailAddresses ?? [])
      .filter((e) => e.verification?.status === 'verified')
      .map((e) => e.emailAddress);
    role = (await bootstrapSuperAdmin(user.id, verified)) ?? role;
  }

  if (role === 'NONE') return { decision: 'no_role', user: null };
  const staff = { ...user, platformRole: role };
  const token = (await cookies()).get(CONSOLE_COOKIE)?.value;
  const decision = decidePlatformAccess(role, await hasPassedTwoFactor(user.id, sessionId, token));
  if (decision === 'no_role') return { decision, user: null };
  if (decision === 'needs_two_factor') return { decision, user: null, staff };
  return { decision, user: staff };
}

/**
 * For console API routes: the staff member, or the response to send. Anyone
 * without a platform role gets a 404, so the console's routes stay unlisted.
 */
export async function requirePlatformUser(options: { superAdmin?: boolean } = {}): Promise<PlatformUser | NextResponse> {
  const access = await getPlatformAccess();
  if (access.decision === 'signed_out') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (access.decision === 'no_role') return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (access.decision === 'needs_two_factor') {
    return NextResponse.json({ error: 'Enter a code from your authenticator app to use the console.' }, { status: 403 });
  }
  if (access.decision !== 'allowed') return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (options.superAdmin && access.user.platformRole !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Only a super admin can do this.' }, { status: 403 });
  }
  return access.user;
}

/**
 * For the two routes that set up and check the authenticator, the only ones
 * open before the second step: the staff member and their sign-in session.
 */
export async function requireStaffSession(): Promise<{ staff: PlatformUser; clerkSessionId: string } | NextResponse> {
  const access = await getPlatformAccess();
  if (access.decision === 'signed_out') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (access.decision === 'no_role') return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  const { sessionId } = await auth();
  if (!sessionId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return { staff: access.decision === 'allowed' ? access.user : access.staff, clerkSessionId: sessionId };
}
