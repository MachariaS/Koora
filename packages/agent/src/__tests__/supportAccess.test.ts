import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  activeSupportGrant,
  authoriseSupportSync,
  grantSupportAccess,
  openSupportData,
  requestSupportAccess,
  restoreSupportAccess,
  revokeSupportAccess,
  supportAccessState,
  supportGrantSchema,
} from '../supportAccess';
import type { TeamActor } from '../team';

describe('support grant input (O6, no database)', () => {
  it('takes a scope and one of three durations, and nothing else', () => {
    expect(supportGrantSchema.parse({ scope: 'VIEW', duration: '7d' })).toEqual({ scope: 'VIEW', duration: '7d', includeRestricted: false });
    expect(supportGrantSchema.safeParse({ scope: 'VIEW', duration: '90d' }).success).toBe(false);
    expect(supportGrantSchema.safeParse({ scope: 'ADMIN', duration: '24h' }).success).toBe(false);
    expect(supportGrantSchema.safeParse({ scope: 'VIEW', duration: '24h', expiresAt: '2099-01-01' }).success).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('support access (O6)', () => {
  let orgId: string;
  let otherOrgId: string;
  let staffOrg: string;
  let owner: TeamActor;
  let admin: TeamActor;
  let member: TeamActor;
  let staff: { id: string; name: string | null; email: string };
  let sourceId: string;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Granting Org')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other Org')).id;
    staffOrg = (await createTestOrg(prisma, 'Koora')).id;
    const o = await createTestUser(prisma, { organisationId: orgId, role: 'OWNER', name: 'Olu Owner' });
    const a = await createTestUser(prisma, { organisationId: orgId, role: 'ADMIN', name: 'Ada Admin' });
    const m = await createTestUser(prisma, { organisationId: orgId, role: 'MEMBER' });
    owner = { id: o.id, organisationId: orgId, role: 'OWNER' };
    admin = { id: a.id, organisationId: orgId, role: 'ADMIN' };
    member = { id: m.id, organisationId: orgId, role: 'MEMBER' };
    const s = await createTestUser(prisma, { organisationId: staffOrg, role: 'OWNER', name: 'Sam Staff' });
    staff = { id: s.id, name: s.name, email: s.email };

    await prisma.fieldDefinition.create({
      data: { organisationId: orgId, entity: 'employee', key: 'salary', label: 'Salary', type: 'number', restricted: true },
    });
    await prisma.employee.create({
      data: { organisationId: orgId, fullName: 'Wanjiru K', department: 'Ops', attributes: { salary: 90000, shirt: 'M' } },
    });
    sourceId = (
      await prisma.dataSource.create({ data: { organisationId: orgId, name: 'Greenhouse', kind: 'GREENHOUSE' } })
    ).id;
  });

  afterAll(async () => {
    await prisma.adminAuditEvent.deleteMany({ where: { organisationId: { in: [orgId, otherOrgId] } } });
    await prisma.adminAuditEvent.deleteMany({ where: { actorId: staff.id } });
    for (const id of [orgId, otherOrgId]) {
      await prisma.auditEvent.deleteMany({ where: { organisationId: id } });
      await prisma.supportAccessGrant.deleteMany({ where: { organisationId: id } });
      await prisma.supportAccessRequest.deleteMany({ where: { organisationId: id } });
      await prisma.fieldDefinition.deleteMany({ where: { organisationId: id } });
      await prisma.membership.deleteMany({ where: { organisationId: id } });
      await prisma.user.deleteMany({ where: { organisationId: id } });
      await deleteTestOrg(prisma, id);
    }
    await prisma.membership.deleteMany({ where: { organisationId: staffOrg } });
    await prisma.user.deleteMany({ where: { organisationId: staffOrg } });
    await deleteTestOrg(prisma, staffOrg);
  });

  it('without a grant, refuses employees, dashboards and files, and logs each refusal in both logs', async () => {
    for (const kind of ['employees', 'dashboards', 'files'] as const) {
      await expect(openSupportData(staff, orgId, kind)).rejects.toMatchObject({ status: 403 });
    }
    const consoleLog = await prisma.adminAuditEvent.findMany({ where: { organisationId: orgId, action: 'access.refused' } });
    expect(consoleLog.map((e) => e.targetId).sort()).toEqual(['dashboards', 'employees', 'files']);
    expect(consoleLog.every((e) => e.actorId === staff.id)).toBe(true);
    const orgLog = await prisma.auditEvent.findMany({ where: { organisationId: orgId, action: 'support.refused' } });
    expect(orgLog).toHaveLength(3);
    expect(orgLog[0]).toMatchObject({ actorType: 'SUPPORT', actorLabel: 'Koora Support (Sam Staff)' });
  });

  it('records a request for the organisation to approve, with Owner and Admin addresses to email', async () => {
    const result = await requestSupportAccess(staff, orgId, { scope: 'VIEW', reason: 'Ticket 12: headcount looks off' });
    expect(result.organisationName).toBe('Granting Org');
    expect(result.recipients).toHaveLength(2);
    const state = await supportAccessState(orgId);
    expect(state.active).toBeNull();
    expect(state.requests).toEqual([expect.objectContaining({ scope: 'VIEW', requestedBy: 'Sam Staff' })]);
  });

  it('only Owners and Admins grant, and only the Owner includes restricted fields', async () => {
    await expect(grantSupportAccess(member, { scope: 'VIEW', duration: '24h', includeRestricted: false })).rejects.toMatchObject({ status: 403 });
    await expect(grantSupportAccess(admin, { scope: 'VIEW', duration: '24h', includeRestricted: true })).rejects.toMatchObject({ status: 403 });
  });

  it('a VIEW grant opens the data with restricted fields hidden, logs the look, and answers the request', async () => {
    const now = new Date();
    const grant = await grantSupportAccess(admin, { scope: 'VIEW', duration: '24h', includeRestricted: false }, now);
    expect(grant.expiresAt.getTime() - now.getTime()).toBe(24 * 60 * 60 * 1000);
    expect((await supportAccessState(orgId)).requests).toHaveLength(0);

    const data = await openSupportData(staff, orgId, 'employees');
    expect(data.kind).toBe('employees');
    if (data.kind !== 'employees') return;
    expect(data.hiddenFields).toEqual(['Salary']);
    expect(data.rows[0]!.attributes).toEqual({ shirt: 'M' });
    expect(await prisma.auditEvent.count({ where: { organisationId: orgId, action: 'support.view' } })).toBe(1);
    expect(await prisma.adminAuditEvent.count({ where: { organisationId: orgId, action: 'access.view' } })).toBe(1);

    // A grant for one organisation opens nothing in another.
    await expect(openSupportData(staff, otherOrgId, 'employees')).rejects.toMatchObject({ status: 403 });
  });

  it('a sync needs a SETUP grant', async () => {
    await expect(authoriseSupportSync(staff, orgId, sourceId)).rejects.toMatchObject({ status: 403 });
    await expect(authoriseSupportSync(staff, otherOrgId, sourceId)).rejects.toMatchObject({ status: 404 });
    await grantSupportAccess(owner, { scope: 'SETUP', duration: '7d', includeRestricted: true });
    await expect(authoriseSupportSync(staff, orgId, sourceId)).resolves.toMatchObject({ kind: 'GREENHOUSE' });
    expect(await prisma.auditEvent.count({ where: { organisationId: orgId, action: 'support.sync' } })).toBe(1);
  });

  it('a new grant replaces the live one; the Owner’s grant shows restricted fields', async () => {
    const state = await supportAccessState(orgId);
    expect(state.history.filter((g) => g.state === 'active')).toHaveLength(1);
    expect(state.active).toMatchObject({ scope: 'SETUP', includeRestricted: true, grantedBy: 'Olu Owner' });
    const data = await openSupportData(staff, orgId, 'employees');
    if (data.kind !== 'employees') throw new Error('expected employees');
    expect(data.hiddenFields).toEqual([]);
    expect(data.rows[0]!.attributes).toEqual({ salary: 90000, shirt: 'M' });
  });

  it('revoke ends access at once; restore undoes it; another organisation cannot touch the grant', async () => {
    const live = (await activeSupportGrant(orgId))!;
    const outsider: TeamActor = { id: owner.id, organisationId: otherOrgId, role: 'OWNER' };
    await expect(revokeSupportAccess(outsider, live.id)).rejects.toMatchObject({ status: 404 });

    await revokeSupportAccess(admin, live.id);
    expect(await activeSupportGrant(orgId)).toBeNull();
    await expect(openSupportData(staff, orgId, 'files')).rejects.toMatchObject({ status: 403 });
    await expect(revokeSupportAccess(admin, live.id)).rejects.toMatchObject({ status: 409 });

    await restoreSupportAccess(admin, live.id);
    expect((await activeSupportGrant(orgId))?.id).toBe(live.id);
  });

  it('expires on its own', async () => {
    const live = (await activeSupportGrant(orgId))!;
    const later = new Date(live.expiresAt.getTime() + 1000);
    expect(await activeSupportGrant(orgId, later)).toBeNull();
    await expect(openSupportData(staff, orgId, 'dashboards', later)).rejects.toMatchObject({ status: 403 });
    await revokeSupportAccess(owner, live.id);
    await expect(restoreSupportAccess(owner, live.id, later)).rejects.toMatchObject({ status: 409 });
  });
});
