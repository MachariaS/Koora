import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma, deleteOrganisationRecords, importFileKeys } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';

const uid = () => randomUUID().slice(0, 8);

async function user(organisationId: string | null, role: 'OWNER' | 'MEMBER' = 'MEMBER', extra: Record<string, unknown> = {}) {
  const id = uid();
  return prisma.user.create({
    data: {
      clerkId: `user_${id}`,
      email: `${id}@example.com`,
      organisationId,
      role,
      ...(organisationId ? { memberships: { create: { organisationId, role } } } : {}),
      ...extra,
    },
  });
}

/** An organisation with a row in every table that hangs off it. */
async function populatedOrg(name: string) {
  const org = await createTestOrg(prisma, name);
  const owner = await user(org.id, 'OWNER');
  const member = await user(org.id);
  const source = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'team.csv', kind: 'CSV' } });
  await prisma.importRun.create({ data: { dataSourceId: source.id, status: 'COMPLETE', metadata: { fileKey: `${name}-live.csv` } } });
  await prisma.importRun.create({
    data: { dataSourceId: source.id, status: 'COMPLETE', metadata: { fileKey: `${name}-gone.csv`, fileDeletedAt: '2026-01-01' } },
  });
  await prisma.fieldMapping.create({ data: { dataSourceId: source.id, sourceField: 'Name', canonicalField: 'fullName' } });
  const boss = await prisma.employee.create({ data: { organisationId: org.id, dataSourceId: source.id, fullName: 'Boss' } });
  await prisma.employee.create({ data: { organisationId: org.id, fullName: 'Report', managerId: boss.id } });
  const role = await prisma.pipelineRole.create({ data: { organisationId: org.id, title: 'Nurse', hiringManagerId: boss.id } });
  const application = await prisma.application.create({ data: { pipelineRoleId: role.id, candidateName: 'Cand', stage: 'Offer' } });
  await prisma.offer.create({ data: { organisationId: org.id, applicationId: application.id } });
  const layout = await prisma.dashboardLayout.create({
    data: { organisationId: org.id, createdByUserId: owner.id, name: 'Main', layoutConfig: {} },
  });
  await prisma.agentTask.create({
    data: { organisationId: org.id, userId: owner.id, layoutId: layout.id, prompt: 'Weekly', cadence: 'DAILY', hour: 6 },
  });
  const dataset = await prisma.dataset.create({ data: { organisationId: org.id, key: `ds_${uid()}`, name: 'Visits' } });
  await prisma.datasetRow.create({ data: { organisationId: org.id, datasetId: dataset.id, dataSourceId: source.id, attributes: {} } });
  await prisma.invite.create({ data: { organisationId: org.id, email: `${uid()}@example.com`, invitedById: owner.id, expiresAt: new Date(Date.now() + 1e9) } });
  await prisma.shareLink.create({
    data: { organisationId: org.id, layoutId: layout.id, createdByUserId: owner.id, tokenHash: `hash-${uid()}`, filters: {}, expiresAt: new Date(Date.now() + 1e9) },
  });
  return { org, owner, member };
}

describe.skipIf(!hasTestDatabase)('deleting an organisation (F3.9)', () => {
  const cleanup: { users: string[] } = { users: [] };

  afterAll(async () => {
    // Only organisation B survives the tests.
    await prisma.dashboardLayout.deleteMany({ where: { organisationId: b.org.id } });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.users } } });
    await deleteTestOrg(prisma, b.org.id);
  });

  let a: Awaited<ReturnType<typeof populatedOrg>>;
  let b: Awaited<ReturnType<typeof populatedOrg>>;

  beforeAll(async () => {
    a = await populatedOrg(`del-a-${uid()}`);
    b = await populatedOrg(`del-b-${uid()}`);
    cleanup.users.push(a.owner.id, a.member.id, b.owner.id, b.member.id);
  });

  it('lists the files still kept for the organisation, or one of its sources, only', async () => {
    expect(await importFileKeys(prisma, { organisationId: a.org.id })).toEqual([`${a.org.name}-live.csv`]);
    const source = await prisma.dataSource.findFirstOrThrow({ where: { organisationId: b.org.id } });
    expect(await importFileKeys(prisma, { dataSourceId: source.id })).toEqual([`${b.org.name}-live.csv`]);
  });

  it('deletes every row of one organisation and leaves the other untouched', async () => {
    const removed = await user(null, 'MEMBER', { removedFromOrganisationId: a.org.id });
    cleanup.users.push(removed.id);
    const before = await counts(b.org.id);

    const result = await deleteOrganisationRecords(prisma, a.org.id);

    expect(result.usersDeleted).toBe(2);
    expect(await prisma.organisation.findUnique({ where: { id: a.org.id } })).toBeNull();
    expect(await counts(a.org.id)).toEqual({
      users: 0, sources: 0, runs: 0, mappings: 0, employees: 0, roles: 0, applications: 0,
      offers: 0, layouts: 0, tasks: 0, datasets: 0, rows: 0, invites: 0, shareLinks: 0,
    });
    expect(await prisma.user.findMany({ where: { id: { in: [a.owner.id, a.member.id] } } })).toEqual([]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: removed.id } })).removedFromOrganisationId).toBeNull();

    expect(await counts(b.org.id)).toEqual(before);
    expect(before.employees).toBe(2);
  });

  it('keeps, without an organisation, a member who owns dashboards elsewhere', async () => {
    const c = await populatedOrg(`del-c-${uid()}`);
    cleanup.users.push(c.owner.id, c.member.id);
    await prisma.dashboardLayout.create({
      data: { organisationId: b.org.id, createdByUserId: c.member.id, name: 'Shared', layoutConfig: {} },
    });

    const result = await deleteOrganisationRecords(prisma, c.org.id);

    expect(result.usersDeleted).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: c.member.id } })).organisationId).toBeNull();
  });

  it('keeps someone who belongs to another organisation too, and moves them there (F4.2)', async () => {
    const d = await populatedOrg(`del-d-${uid()}`);
    cleanup.users.push(d.owner.id, d.member.id);
    await prisma.membership.create({ data: { userId: d.member.id, organisationId: b.org.id, role: 'ADMIN' } });
    // Someone active in B who also belongs to D.
    const visitor = await user(b.org.id, 'MEMBER');
    cleanup.users.push(visitor.id);
    await prisma.membership.create({ data: { userId: visitor.id, organisationId: d.org.id, role: 'OWNER' } });

    const result = await deleteOrganisationRecords(prisma, d.org.id);

    expect(result.usersDeleted).toBe(1);
    expect(await prisma.user.findUnique({ where: { id: d.owner.id } })).toBeNull();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: d.member.id } })).toMatchObject({ organisationId: b.org.id, role: 'ADMIN' });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: visitor.id } })).toMatchObject({ organisationId: b.org.id, role: 'MEMBER' });
    expect(await prisma.membership.count({ where: { organisationId: d.org.id } })).toBe(0);
  });
});

async function counts(organisationId: string) {
  const bySource = { dataSource: { organisationId } };
  return {
    users: await prisma.user.count({ where: { organisationId } }),
    sources: await prisma.dataSource.count({ where: { organisationId } }),
    runs: await prisma.importRun.count({ where: bySource }),
    mappings: await prisma.fieldMapping.count({ where: bySource }),
    employees: await prisma.employee.count({ where: { organisationId } }),
    roles: await prisma.pipelineRole.count({ where: { organisationId } }),
    applications: await prisma.application.count({ where: { pipelineRole: { organisationId } } }),
    offers: await prisma.offer.count({ where: { organisationId } }),
    layouts: await prisma.dashboardLayout.count({ where: { organisationId } }),
    tasks: await prisma.agentTask.count({ where: { organisationId } }),
    datasets: await prisma.dataset.count({ where: { organisationId } }),
    rows: await prisma.datasetRow.count({ where: { organisationId } }),
    invites: await prisma.invite.count({ where: { organisationId } }),
    shareLinks: await prisma.shareLink.count({ where: { organisationId } }),
  };
}
