import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { entryReasonSchema, entryReasonText, listAdminLog, recordAdminAction, recordOrganisationOpen } from '../adminAudit';

describe('console log reasons (O8, no database)', () => {
  it('needs a reason, and words for Something else', () => {
    expect(entryReasonSchema.safeParse({}).success).toBe(false);
    expect(entryReasonSchema.safeParse({ why: 'curious' }).success).toBe(false);
    expect(entryReasonSchema.safeParse({ why: 'other' }).success).toBe(false);
    expect(entryReasonSchema.safeParse({ why: 'other', detail: 'hm' }).success).toBe(false);
    const ok = entryReasonSchema.parse({ why: 'support', detail: ' Ticket 42 ' });
    expect(entryReasonText(ok)).toBe('Answering a support request: Ticket 42');
    expect(entryReasonText(entryReasonSchema.parse({ why: 'error' }))).toBe('Looking into an error or a failed sync');
  });
});

describe.skipIf(!hasTestDatabase)('console log (O8)', () => {
  let orgId: string;
  let staffOrg: string;
  let staff: { id: string; name: string | null; email: string };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Audited Org')).id;
    staffOrg = (await createTestOrg(prisma, 'Koora')).id;
    const user = await createTestUser(prisma, { organisationId: staffOrg, role: 'OWNER', name: 'Sam Staff' });
    staff = { id: user.id, name: user.name, email: user.email };
  });

  afterAll(async () => {
    await prisma.adminAuditEvent.deleteMany({ where: { actorId: staff.id } });
    await prisma.adminAuditEvent.deleteMany({ where: { organisationId: orgId } });
    await deleteTestOrg(prisma, staffOrg);
    await prisma.organisation.deleteMany({ where: { id: orgId } });
  });

  it('records who, what, which organisation and why', async () => {
    await recordAdminAction(staff, 'flag.set', {
      organisationId: orgId,
      target: { type: 'flag', id: 'agent', label: 'agent' },
      details: { previous: true, enabled: false },
    });
    const [entry] = await listAdminLog({ organisationId: orgId });
    expect(entry).toMatchObject({
      actor: 'Sam Staff',
      action: 'flag.set',
      label: 'Changed a feature flag',
      organisationName: 'Audited Org',
      target: 'agent',
      details: { previous: true, enabled: false },
    });
  });

  it('logs opening an organisation once per reason within 30 minutes', async () => {
    const now = new Date();
    expect(await recordOrganisationOpen(staff, orgId, 'Helping with set-up', now)).toEqual({ recorded: true });
    expect(await recordOrganisationOpen(staff, orgId, 'Helping with set-up', new Date(now.getTime() + 60_000))).toEqual({
      recorded: false,
    });
    expect(await recordOrganisationOpen(staff, orgId, 'Answering a support request', now)).toEqual({ recorded: true });
    const opens = await listAdminLog({ organisationId: orgId, action: 'org.open' });
    expect(opens.map((o) => o.reason).sort()).toEqual(['Answering a support request', 'Helping with set-up']);
  });

  it('filters by staff member', async () => {
    const mine = await listAdminLog({ actorId: staff.id });
    expect(mine.length).toBeGreaterThanOrEqual(3);
    expect(mine.every((e) => e.actor === 'Sam Staff')).toBe(true);
  });

  it('keeps the entries after the organisation is deleted', async () => {
    await deleteTestOrg(prisma, orgId);
    const kept = await listAdminLog({ organisationId: orgId });
    expect(kept.length).toBeGreaterThanOrEqual(3);
    expect(kept[0].organisationName).toBe('Audited Org');
  });
});
