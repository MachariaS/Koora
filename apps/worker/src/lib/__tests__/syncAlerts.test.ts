import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

const sent = vi.hoisted(() => [] as Array<{ to: string[]; subject: string; text: string }>);
vi.mock('../email.js', async (importActual) => ({
  ...(await importActual<typeof import('../email.js')>()),
  sendEmail: async (m: { to: string[]; subject: string; text: string }) => {
    sent.push(m);
    return { sent: true };
  },
}));

import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { recordSyncFailure, recordSyncSuccess } from '../syncAlerts';

describe.skipIf(!hasTestDatabase)('sync failure alerts', () => {
  let orgId: string;
  let otherOrgId: string;
  let sourceId: string;
  const userIds: string[] = [];

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Alerts')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other')).id;
    const tag = randomUUID().slice(0, 8);
    for (const [organisationId, role, name] of [
      [orgId, 'OWNER', 'owner'],
      [orgId, 'MEMBER', 'member'],
      [otherOrgId, 'OWNER', 'other'],
    ] as const) {
      const u = await prisma.user.create({
        data: {
          clerkId: `${name}-${tag}`,
          email: `${name}-${tag}@test.koora`,
          organisationId,
          role,
          memberships: { create: { organisationId, role } },
        },
      });
      userIds.push(u.id);
    }
    sourceId = (
      await prisma.dataSource.create({ data: { organisationId: orgId, name: 'Greenhouse', kind: 'GREENHOUSE', status: 'ACTIVE' } })
    ).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  beforeEach(() => {
    sent.length = 0;
  });

  it('emails the organisation’s owners once when a source starts failing', async () => {
    expect(await recordSyncFailure(sourceId, 'Greenhouse API error 401')).toEqual({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toHaveLength(1);
    expect(sent[0]!.to[0]).toMatch(/^owner-/);
    expect(sent[0]!.subject).toBe('Koora could not sync Greenhouse');
    expect(sent[0]!.text).toContain('Greenhouse API error 401');

    expect(await recordSyncFailure(sourceId, 'Greenhouse API error 401')).toBeNull();
    expect(sent).toHaveLength(1);
    const source = await prisma.dataSource.findUniqueOrThrow({ where: { id: sourceId } });
    expect(source).toMatchObject({ status: 'ERROR', syncFailureCount: 2, lastSyncError: 'Greenhouse API error 401' });
  });

  it('alerts again after the source recovered and broke once more', async () => {
    await recordSyncSuccess(sourceId);
    await recordSyncFailure(sourceId, 'timeout');
    expect(sent).toHaveLength(1);
  });
});
