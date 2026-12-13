import type { Prisma, PrismaClient, Role } from '@prisma/client';

// ── Memberships (F4.2) ──────────────────────────────────────────────────────
//
// A person can belong to several organisations, with a role in each. The
// Membership rows are the record of who belongs where. User.organisationId
// and User.role mirror the organisation the person is working in now, so
// every org-scoped query keeps reading the session's organisation and role.
// Keep the two in step: change them only through these helpers.

type Db = PrismaClient | Prisma.TransactionClient;

/** Users who belong to the organisation, optionally with one of the roles. */
export function memberOfOrganisation(organisationId: string, roles?: Role[]): Prisma.UserWhereInput {
  return { memberships: { some: { organisationId, ...(roles ? { role: { in: roles } } : {}) } } };
}

export interface MembershipView {
  organisationId: string;
  name: string;
  role: Role;
  /** The agency organisation managing this one, if any. */
  managedBy: string | null;
  active: boolean;
}

/** The organisations a person belongs to, the active one first, then by name. */
export async function listMemberships(db: Db, userId: string): Promise<MembershipView[]> {
  const [user, rows] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { organisationId: true } }),
    db.membership.findMany({
      where: { userId },
      select: {
        organisationId: true,
        role: true,
        organisation: { select: { name: true, managedBy: { select: { name: true } } } },
      },
    }),
  ]);
  return rows
    .map((m) => ({
      organisationId: m.organisationId,
      name: m.organisation.name,
      role: m.role,
      managedBy: m.organisation.managedBy?.name ?? null,
      active: m.organisationId === user?.organisationId,
    }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

/**
 * Gives the person a role in the organisation, or changes it. Makes it the
 * active organisation when they have none, or when `activate` is set.
 */
export async function addMembership(
  db: Db,
  userId: string,
  organisationId: string,
  role: Role,
  options: { activate?: boolean } = {},
): Promise<void> {
  await db.membership.upsert({
    where: { userId_organisationId: { userId, organisationId } },
    create: { userId, organisationId, role },
    update: { role },
  });
  if (options.activate) {
    await db.user.update({ where: { id: userId }, data: { organisationId, role } });
    return;
  }
  // Mirror the role if this is the active organisation; adopt it if there is none.
  await db.user.updateMany({ where: { id: userId, organisationId }, data: { role } });
  await db.user.updateMany({ where: { id: userId, organisationId: null }, data: { organisationId, role } });
}

/**
 * Makes the organisation the one the person works in. Returns their role
 * there, or null when they do not belong to it (nothing changes).
 */
export async function switchOrganisation(db: Db, userId: string, organisationId: string): Promise<Role | null> {
  const membership = await db.membership.findUnique({
    where: { userId_organisationId: { userId, organisationId } },
    select: { role: true },
  });
  if (!membership) return null;
  await db.user.update({ where: { id: userId }, data: { organisationId, role: membership.role } });
  return membership.role;
}

/**
 * Takes the person out of the organisation. If they were working in it, they
 * move to their newest other organisation, or to none. Returns where they
 * are now.
 */
export async function removeMembership(db: Db, userId: string, organisationId: string): Promise<string | null> {
  await db.membership.deleteMany({ where: { userId, organisationId } });
  const user = await db.user.findUnique({ where: { id: userId }, select: { organisationId: true } });
  if (!user) return null;
  if (user.organisationId && user.organisationId !== organisationId) return user.organisationId;
  const next = await db.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { organisationId: true, role: true },
  });
  await db.user.update({
    where: { id: userId },
    data: next ? { organisationId: next.organisationId, role: next.role } : { organisationId: null, role: 'MEMBER' },
  });
  return next?.organisationId ?? null;
}
