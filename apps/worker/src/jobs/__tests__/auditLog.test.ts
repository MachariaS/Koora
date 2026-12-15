import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listAuditEvents, prisma, recordAudit } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { auditRetentionProcessor } from '../auditRetention';

const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!hasTestDatabase)('audit log (F4.5)', () => {
  let orgA: string;
  let orgB: string;
  let userA: string;

  beforeAll(async () => {
    orgA = (await createTestOrg(prisma, 'Audit A')).id;
    orgB = (await createTestOrg(prisma, 'Audit B')).id;
    userA = (await createTestUser(prisma, { organisationId: orgA, role: 'OWNER', name: 'Wanjiru' })).id;
  });

  afterAll(async () => {
    await deleteTestOrg(prisma, orgA);
    await deleteTestOrg(prisma, orgB);
  });

  it('records who did what to which target, with the person named', async () => {
    await recordAudit(prisma, {
      organisationId: orgA,
      userId: userA,
      action: 'dashboard.rename',
      target: { type: 'dashboard', id: 'd1', label: 'Hiring' },
      details: { from: 'Old name' },
    });
    const { entries } = await listAuditEvents(prisma, orgA);
    expect(entries[0]).toMatchObject({
      actorType: 'USER',
      actor: 'Wanjiru',
      action: 'dashboard.rename',
      label: 'Renamed a dashboard',
      category: 'change',
      target: { type: 'dashboard', id: 'd1', label: 'Hiring' },
      details: { from: 'Old name' },
    });
  });

  it('skips a repeat of the same action within the dedupe window', async () => {
    const input = {
      organisationId: orgA,
      userId: userA,
      action: 'dashboard.update' as const,
      target: { type: 'dashboard', id: 'd2' },
      dedupeMinutes: 10,
    };
    await recordAudit(prisma, input);
    await recordAudit(prisma, input);
    await recordAudit(prisma, { ...input, target: { type: 'dashboard', id: 'd3' } });
    const count = await prisma.auditEvent.count({ where: { organisationId: orgA, action: 'dashboard.update' } });
    expect(count).toBe(2);
  });

  it('names agent and public actors', async () => {
    await recordAudit(prisma, { organisationId: orgA, userId: userA, actorType: 'AGENT', action: 'agent.auto_apply' });
    await recordAudit(prisma, { organisationId: orgA, actorType: 'PUBLIC', action: 'share.view' });
    const { entries } = await listAuditEvents(prisma, orgA, { category: 'agent' });
    expect(entries.map((e) => e.actor)).toEqual(['Koora agent for Wanjiru']);
    const views = await listAuditEvents(prisma, orgA, { category: 'view' });
    expect(views.entries.map((e) => e.actor)).toEqual(['Someone with the link']);
  });

  it('never shows one organisation another one’s entries', async () => {
    await recordAudit(prisma, { organisationId: orgB, action: 'org.branding' });
    const a = await listAuditEvents(prisma, orgA);
    const b = await listAuditEvents(prisma, orgB);
    expect(a.entries.some((e) => e.action === 'org.branding')).toBe(false);
    expect(b.entries.map((e) => e.action)).toEqual(['org.branding']);
  });

  it('pages newest first with a cursor, and filters by date', async () => {
    const first = await listAuditEvents(prisma, orgA, { limit: 2 });
    expect(first.entries).toHaveLength(2);
    expect(first.nextCursor).toBe(first.entries[1]!.id);
    const rest = await listAuditEvents(prisma, orgA, { limit: 100, cursor: first.nextCursor! });
    const all = [...first.entries, ...rest.entries];
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    expect(all.map((e) => e.at)).toEqual([...all.map((e) => e.at)].sort().reverse());
    expect(rest.nextCursor).toBeNull();
    const future = await listAuditEvents(prisma, orgA, { from: new Date(Date.now() + DAY) });
    expect(future.entries).toEqual([]);
  });

  it('keeps a removed member’s name on their entries', async () => {
    const leaver = await createTestUser(prisma, { organisationId: orgA, name: 'Otieno' });
    await recordAudit(prisma, { organisationId: orgA, userId: leaver.id, action: 'source.export' });
    await prisma.membership.deleteMany({ where: { userId: leaver.id } });
    await prisma.user.delete({ where: { id: leaver.id } });
    const { entries } = await listAuditEvents(prisma, orgA, { category: 'export' });
    expect(entries[0]).toMatchObject({ actor: 'Otieno', action: 'source.export' });
  });

  it('deletes entries older than 12 months and keeps the rest', async () => {
    const old = await prisma.auditEvent.create({
      data: { organisationId: orgA, action: 'org.digest', createdAt: new Date(Date.now() - 366 * DAY) },
    });
    const recent = await prisma.auditEvent.create({
      data: { organisationId: orgA, action: 'org.digest', createdAt: new Date(Date.now() - 300 * DAY) },
    });
    const { deleted } = await auditRetentionProcessor(null);
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await prisma.auditEvent.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.auditEvent.findUnique({ where: { id: recent.id } })).not.toBeNull();
  });
});
