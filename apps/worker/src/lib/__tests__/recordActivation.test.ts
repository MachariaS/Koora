import { afterAll, describe, expect, it } from 'vitest';
import { prisma, recordActivation } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';

describe.skipIf(!hasTestDatabase)('recordActivation', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  it('keeps only the first time an organisation reaches a step', async () => {
    const org = await createTestOrg(prisma, 'Activation test');
    orgIds.push(org.id);
    const first = new Date('2026-12-01T09:00:00Z');

    await recordActivation(prisma, org.id, 'SOURCE_CONNECTED', first);
    await recordActivation(prisma, org.id, 'SOURCE_CONNECTED', new Date('2026-12-05T09:00:00Z'));
    await recordActivation(prisma, org.id, 'SIGNED_UP', first);

    const events = await prisma.activationEvent.findMany({
      where: { organisationId: org.id },
      orderBy: { step: 'asc' },
    });
    expect(events.map((e) => [e.step, e.occurredAt.toISOString()])).toEqual([
      ['SIGNED_UP', first.toISOString()],
      ['SOURCE_CONNECTED', first.toISOString()],
    ]);
  });

  it('keeps each organisation\'s steps separate', async () => {
    const a = await createTestOrg(prisma, 'Activation A');
    const b = await createTestOrg(prisma, 'Activation B');
    orgIds.push(a.id, b.id);

    await recordActivation(prisma, a.id, 'DASHBOARD_VIEWED');

    expect(await prisma.activationEvent.count({ where: { organisationId: a.id } })).toBe(1);
    expect(await prisma.activationEvent.count({ where: { organisationId: b.id } })).toBe(0);
  });

  it('never throws, so tracking cannot break the request it rides on', async () => {
    await expect(recordActivation(prisma, 'no-such-org', 'SIGNED_UP')).resolves.toBeUndefined();
  });
});
