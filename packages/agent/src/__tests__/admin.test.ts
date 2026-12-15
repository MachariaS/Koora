import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  activeAnnouncements,
  addAdminNote,
  announcementSchema,
  createAnnouncement,
  extendInvite,
  findUsers,
  getOrganisationDetail,
  isFeatureEnabled,
  listOrganisations,
  organisationFilterSchema,
  setAnnouncementEnd,
  setFeatureFlag,
  stageOf,
  stuckByStage,
  systemHealth,
} from '../admin';

const DAY = 24 * 60 * 60 * 1000;

describe('admin console (O5, no database)', () => {
  it('takes an organisation’s stage from the furthest step it reached', () => {
    expect(stageOf([])).toBeNull();
    expect(stageOf(['SIGNED_UP'])).toBe('SIGNED_UP');
    expect(stageOf(['SIGNED_UP', 'IMPORT_COMPLETED', 'SOURCE_CONNECTED'])).toBe('IMPORT_COMPLETED');
  });

  it('checks filters and announcements', () => {
    expect(organisationFilterSchema.safeParse({ country: 'ke' }).success).toBe(false);
    expect(organisationFilterSchema.safeParse({ industry: 'Healthcare', active: 'dormant' }).success).toBe(true);
    expect(organisationFilterSchema.safeParse({ plan: 'pro' }).success).toBe(false);
    const now = new Date();
    expect(
      announcementSchema.safeParse({ organisationId: null, message: 'Hi', startsAt: now, endsAt: new Date(now.getTime() - 1) })
        .success,
    ).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('admin console (O5)', () => {
  const tag = randomUUID().slice(0, 8);
  let orgA: string;
  let orgB: string;
  let staffId: string;
  let memberEmail: string;
  let inviteId: string;

  beforeAll(async () => {
    const a = await createTestOrg(prisma, `Console A ${tag}`);
    const b = await createTestOrg(prisma, `Console B ${tag}`);
    orgA = a.id;
    orgB = b.id;
    await prisma.organisation.update({ where: { id: orgA }, data: { industry: 'Healthcare', countries: ['KE'], sizeBand: 'S51_250' } });
    const owner = await createTestUser(prisma, { organisationId: orgA, role: 'OWNER', email: `owner-${tag}@console.test` });
    memberEmail = owner.email;
    const staff = await createTestUser(prisma, { organisationId: orgB, role: 'OWNER' });
    staffId = staff.id;
    await prisma.activationEvent.createMany({
      data: [
        { organisationId: orgA, step: 'SIGNED_UP', occurredAt: new Date(Date.now() - 10 * DAY) },
        { organisationId: orgA, step: 'SOURCE_CONNECTED', occurredAt: new Date(Date.now() - 9 * DAY) },
        { organisationId: orgB, step: 'SIGNED_UP', occurredAt: new Date(Date.now() - 2 * DAY) },
      ],
    });
    await prisma.dataSource.create({
      data: { organisationId: orgA, name: 'HRIS', kind: 'CSV', status: 'ERROR', syncFailureCount: 2, lastSyncError: 'Timed out' },
    });
    await prisma.employee.create({
      data: { organisationId: orgA, externalId: `e-${tag}`, fullName: 'Secret Person', email: `secret-${tag}@a.test` },
    });
    await prisma.auditEvent.create({ data: { organisationId: orgA, actorUserId: owner.id, action: 'dashboard.update' } });
    const invite = await prisma.invite.create({
      data: { organisationId: orgA, email: `invitee-${tag}@console.test`, role: 'VIEWER', expiresAt: new Date(Date.now() - DAY), invitedById: owner.id },
    });
    inviteId = invite.id;
  });

  afterAll(async () => {
    await prisma.announcement.deleteMany({ where: { message: { contains: tag } } });
    if (orgA) await deleteTestOrg(prisma, orgA);
    if (orgB) await deleteTestOrg(prisma, orgB);
  });

  it('lists organisations with their stage, activity and source health, and filters them', async () => {
    const all = await listOrganisations({ q: tag });
    expect(all.map((o) => o.id).sort()).toEqual([orgA, orgB].sort());
    const a = all.find((o) => o.id === orgA)!;
    expect(a).toMatchObject({ stage: 'SOURCE_CONNECTED', members: 1, sources: 1, failingSources: 1, industry: 'Healthcare' });
    expect(a.lastActiveAt).not.toBeNull();

    expect((await listOrganisations({ q: tag, country: 'KE' })).map((o) => o.id)).toEqual([orgA]);
    expect((await listOrganisations({ q: tag, stage: 'SIGNED_UP' })).map((o) => o.id)).toEqual([orgB]);
    expect((await listOrganisations({ q: tag, active: 'week' })).map((o) => o.id)).toEqual([orgA]);
    expect((await listOrganisations({ q: tag, active: 'dormant' })).map((o) => o.id)).toEqual([orgB]);
  });

  it('shows one organisation as metadata and counts, never its records', async () => {
    const detail = await getOrganisationDetail(orgA);
    expect(detail).not.toBeNull();
    expect(detail!.counts.employees).toBe(1);
    expect(detail!.sources[0]).toMatchObject({ name: 'HRIS', lastSyncError: 'Timed out', syncFailureCount: 2 });
    expect(detail!.invites[0]).toMatchObject({ id: inviteId, expired: true });
    expect(detail!.plan).toBe('Pilot');
    expect(JSON.stringify(detail)).not.toContain('Secret');
    expect(await getOrganisationDetail('missing')).toBeNull();
  });

  it('keeps notes and flags to the organisation they are for', async () => {
    await addAdminNote(staffId, orgA, { body: 'Called them about the import.' });
    expect((await getOrganisationDetail(orgA))!.notes[0]).toMatchObject({ body: 'Called them about the import.' });
    expect((await getOrganisationDetail(orgB))!.notes).toEqual([]);

    expect(await isFeatureEnabled(orgA, 'agent')).toBe(true);
    expect(await setFeatureFlag(staffId, orgA, { key: 'agent', enabled: false })).toEqual({ previous: true, enabled: false });
    expect(await isFeatureEnabled(orgA, 'agent')).toBe(false);
    expect(await isFeatureEnabled(orgB, 'agent')).toBe(true);
    await expect(setFeatureFlag(staffId, 'missing', { key: 'agent', enabled: false })).rejects.toMatchObject({ status: 404 });
  });

  it('finds people and waiting invites by email, and extends an invite without changing who sent it', async () => {
    const rows = await findUsers(`${tag}@console`);
    expect(rows.find((r) => r.email === memberEmail)?.organisations).toEqual([
      expect.objectContaining({ id: orgA, role: 'OWNER', active: true }),
    ]);
    expect(rows.find((r) => r.email === `invitee-${tag}@console.test`)?.invites[0]).toMatchObject({ id: inviteId, expired: true });
    expect(await findUsers('a')).toEqual([]);

    const before = await prisma.invite.findUniqueOrThrow({ where: { id: inviteId } });
    const extended = await extendInvite(inviteId, 7);
    expect(extended.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * DAY);
    expect(extended.invitedById).toBe(before.invitedById);
  });

  it('groups organisations by the step they are stuck at', async () => {
    const stuck = await stuckByStage();
    expect(stuck.SOURCE_CONNECTED.some((o) => o.id === orgA)).toBe(true);
    expect(stuck.SIGNED_UP.some((o) => o.id === orgB)).toBe(true);
    expect(stuck.SIGNED_UP.some((o) => o.id === orgA)).toBe(false);
  });

  it('reports sync health by connector and the database size', async () => {
    const health = await systemHealth();
    const csv = health.syncByConnector.find((r) => r.kind === 'CSV');
    expect(csv!.failing).toBeGreaterThanOrEqual(1);
    expect(health.databaseBytes).toBeGreaterThan(0);
  });

  it('shows announcements to everyone or one organisation, only while they run, and ends them early', async () => {
    const now = new Date();
    const all = await createAnnouncement(staffId, {
      organisationId: null,
      message: `Maintenance ${tag}`,
      tone: 'WARNING',
      startsAt: new Date(now.getTime() - 1000),
      endsAt: new Date(now.getTime() + DAY),
    });
    await createAnnouncement(staffId, {
      organisationId: orgA,
      message: `Just A ${tag}`,
      tone: 'INFO',
      startsAt: new Date(now.getTime() - 1000),
      endsAt: new Date(now.getTime() + DAY),
    });
    await createAnnouncement(staffId, {
      organisationId: null,
      message: `Later ${tag}`,
      tone: 'INFO',
      startsAt: new Date(now.getTime() + DAY),
      endsAt: new Date(now.getTime() + 2 * DAY),
    });
    const mine = (list: { message: string }[]) => list.map((a) => a.message).filter((m) => m.includes(tag)).sort();
    expect(mine(await activeAnnouncements(orgA))).toEqual([`Just A ${tag}`, `Maintenance ${tag}`]);
    expect(mine(await activeAnnouncements(orgB))).toEqual([`Maintenance ${tag}`]);

    const { previous } = await setAnnouncementEnd(all.id, new Date());
    expect(mine(await activeAnnouncements(orgB))).toEqual([]);
    await setAnnouncementEnd(all.id, previous);
    expect(mine(await activeAnnouncements(orgB))).toEqual([`Maintenance ${tag}`]);
  });
});
