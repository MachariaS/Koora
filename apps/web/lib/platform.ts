import { auth, currentUser } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { bootstrapSuperAdmin, decidePlatformAccess, type PlatformDecision } from '@koora/agent';
import type { PlatformRole } from '@koora/db';

export interface PlatformUser {
  id: string;
  email: string;
  name: string | null;
  platformRole: PlatformRole;
}

export type PlatformAccess =
  | { decision: 'allowed'; user: PlatformUser }
  | { decision: Exclude<PlatformDecision, 'allowed'> | 'signed_out'; user: null };

/**
 * The signed-in Koora staff member (O4), checked on every console page and
 * API call: a platform role from the database, and two-factor sign-in from
 * Clerk. The first super admin comes from PLATFORM_ADMIN_EMAILS, once.
 */
export async function getPlatformAccess(): Promise<PlatformAccess> {
  const { userId: clerkId } = await auth();
  if (!clerkId) return { decision: 'signed_out', user: null };
  const [user, clerkUser] = await Promise.all([
    prisma.user.findUnique({
      where: { clerkId },
      select: { id: true, email: true, name: true, platformRole: true },
    }),
    currentUser(),
  ]);
  if (!user) return { decision: 'no_role', user: null };

  let role = user.platformRole;
  if (role === 'NONE' && process.env.PLATFORM_ADMIN_EMAILS) {
    const verified = (clerkUser?.emailAddresses ?? [])
      .filter((e) => e.verification?.status === 'verified')
      .map((e) => e.emailAddress);
    role = (await bootstrapSuperAdmin(user.id, verified)) ?? role;
  }

  const decision = decidePlatformAccess(role, clerkUser?.twoFactorEnabled ?? false);
  if (decision !== 'allowed') return { decision, user: null };
  return { decision, user: { ...user, platformRole: role } };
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
    return NextResponse.json({ error: 'Turn on two-step verification in your account to use the console.' }, { status: 403 });
  }
  if (access.decision !== 'allowed') return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (options.superAdmin && access.user.platformRole !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Only a super admin can do this.' }, { status: 403 });
  }
  return access.user;
}
