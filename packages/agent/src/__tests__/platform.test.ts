import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { bootstrapSuperAdmin, decidePlatformAccess, PlatformError, platformRoleSchema, setPlatformRole } from '../platform';

describe('platform access (O4, no database)', () => {
  it('needs a platform role and two-factor sign-in', () => {
    expect(decidePlatformAccess('NONE', true)).toBe('no_role');
    expect(decidePlatformAccess(null, true)).toBe('no_role');
    expect(decidePlatformAccess('SUPPORT', false)).toBe('needs_two_factor');
    expect(decidePlatformAccess('SUPER_ADMIN', false)).toBe('needs_two_factor');
    expect(decidePlatformAccess('SUPPORT', true)).toBe('allowed');
    expect(decidePlatformAccess('SUPER_ADMIN', true)).toBe('allowed');
  });

  it('accepts only known roles', () => {
    expect(platformRoleSchema.safeParse({ platformRole: 'GOD' }).success).toBe(false);
    expect(platformRoleSchema.safeParse({ platformRole: 'SUPPORT', extra: 1 }).success).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('platform roles (O4)', () => {
  let orgId: string;
  const ids: Record<string, string> = {};
  let otherSuperAdmins: string[] = [];

  beforeAll(async () => {
    // Other suites' data must not hold the role, or the bootstrap would rightly refuse.
    otherSuperAdmins = (await prisma.user.findMany({ where: { platformRole: 'SUPER_ADMIN' }, select: { id: true } })).map((u) => u.id);
    await prisma.user.updateMany({ where: { id: { in: otherSuperAdmins } }, data: { platformRole: 'NONE' } });
    orgId = (await createTestOrg(prisma)).id;
    for (const name of ['boss', 'helper', 'customer']) {
      ids[name] = (await createTestUser(prisma, { organisationId: orgId, email: `${name}-${orgId}@test.koora` })).id;
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { organisationId: orgId } });
    await deleteTestOrg(prisma, orgId);
    await prisma.user.updateMany({ where: { id: { in: otherSuperAdmins } }, data: { platformRole: 'SUPER_ADMIN' } });
  });

  it('makes the first listed person a super admin, and nobody after that', async () => {
    const list = `someone@else.co, BOSS-${orgId}@test.koora`;
    expect(await bootstrapSuperAdmin(ids.customer!, [`customer-${orgId}@test.koora`], list)).toBeNull();
    expect(await bootstrapSuperAdmin(ids.boss!, [`boss-${orgId}@test.koora`], list)).toBe('SUPER_ADMIN');
    // The list no longer promotes anyone once a super admin exists.
    expect(await bootstrapSuperAdmin(ids.helper!, [`helper-${orgId}@test.koora`], `helper-${orgId}@test.koora`)).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ids.helper! } })).platformRole).toBe('NONE');
  });

  it('lets only a super admin set roles, never their own', async () => {
    const boss = { id: ids.boss!, platformRole: 'SUPER_ADMIN' as const };
    expect(await setPlatformRole(boss, ids.helper!, 'SUPPORT')).toMatchObject({ previous: 'NONE' });
    const helper = { id: ids.helper!, platformRole: 'SUPPORT' as const };
    await expect(setPlatformRole(helper, ids.customer!, 'SUPPORT')).rejects.toMatchObject({ status: 403 });
    await expect(setPlatformRole(boss, ids.boss!, 'NONE')).rejects.toBeInstanceOf(PlatformError);
    await expect(setPlatformRole(boss, 'missing', 'NONE')).rejects.toMatchObject({ status: 404 });
  });
});
