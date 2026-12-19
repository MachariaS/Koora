// Platform roles (O4): Koora staff access to the admin console, kept apart
// from organisation roles. A customer is always NONE. SUPPORT works the
// console; SUPER_ADMIN also sets other people's platform roles. Nothing in the
// customer app can change a platform role.

import { z } from 'zod';
import { prisma } from '@koora/db';
import type { PlatformRole } from '@prisma/client';

export const PLATFORM_ROLES = ['NONE', 'SUPPORT', 'SUPER_ADMIN'] as const;
export const PLATFORM_ROLE_LABELS: Record<PlatformRole, string> = {
  NONE: 'None',
  SUPPORT: 'Support',
  SUPER_ADMIN: 'Super admin',
};

export const platformRoleSchema = z.object({ platformRole: z.enum(PLATFORM_ROLES) }).strict();

export class PlatformError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

export type PlatformDecision = 'allowed' | 'no_role' | 'needs_two_factor';

/**
 * Whether someone may use the admin console. Pure. Every platform role needs
 * an authenticator code in this sign-in session (staffTwoFactor.ts).
 */
export function decidePlatformAccess(role: PlatformRole | null | undefined, passedTwoFactor: boolean): PlatformDecision {
  if (!role || role === 'NONE') return 'no_role';
  return passedTwoFactor ? 'allowed' : 'needs_two_factor';
}

export function isSuperAdmin(role: PlatformRole | null | undefined): boolean {
  return role === 'SUPER_ADMIN';
}

/**
 * The first super admin. While nobody holds SUPER_ADMIN, a person whose
 * verified email is on the deploy's PLATFORM_ADMIN_EMAILS list becomes one;
 * after that the list does nothing and roles change only in the console or by
 * the seed script. Returns the role the person ends with.
 */
export async function bootstrapSuperAdmin(
  userId: string,
  verifiedEmails: string[],
  list = process.env.PLATFORM_ADMIN_EMAILS,
): Promise<PlatformRole | null> {
  const listed = (list ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const mine = verifiedEmails.map((e) => e.trim().toLowerCase());
  if (!mine.some((e) => listed.includes(e))) return null;
  if ((await prisma.user.count({ where: { platformRole: 'SUPER_ADMIN' } })) > 0) return null;
  await prisma.user.update({ where: { id: userId }, data: { platformRole: 'SUPER_ADMIN' } });
  return 'SUPER_ADMIN';
}

/**
 * Sets someone's platform role. Only a super admin may, never on themselves,
 * and the last super admin cannot be removed.
 */
export async function setPlatformRole(
  actor: { id: string; platformRole: PlatformRole },
  userId: string,
  platformRole: PlatformRole,
): Promise<{ previous: PlatformRole; email: string }> {
  if (!isSuperAdmin(actor.platformRole)) throw new PlatformError('Only a super admin can change platform roles.', 403);
  if (actor.id === userId) throw new PlatformError('Ask another super admin to change your own platform role.', 400);
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true, email: true } });
  if (!target) throw new PlatformError('User not found.', 404);
  await prisma.user.update({ where: { id: userId }, data: { platformRole } });
  return { previous: target.platformRole, email: target.email };
}
