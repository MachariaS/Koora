import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { Digest } from '@koora/agent';
import type { EmailMessage } from '../../lib/email';
import { renderDigestEmail, weeklyDigestProcessor } from '../weeklyDigest';

const now = new Date('2026-05-13T06:10:00Z'); // a Wednesday

describe('renderDigestEmail', () => {
  const digest: Digest = {
    organisationName: 'Acme <Ltd>',
    agency: null,
    periodLabel: 'Week to May 13',
    generatedAt: now.toISOString(),
    headline: { label: 'Headcount', value: 42, previousValue: 40, change: 2 },
    changes: [
      {
        key: 'card:l1:w1',
        label: 'Engineering hires',
        value: 4,
        formattedValue: '4',
        previousValue: 2,
        changePercent: 100,
        direction: 'up',
        explanation: 'Engineering hires rose 100% to 4, against 2 in the previous 30 days.',
        link: '/dashboard?layout=l1',
      },
    ],
  };

  it('has the headline, each change with its explanation and chart link, escaped', () => {
    const email = renderDigestEmail(digest);
    expect(email.subject).toBe('Koora weekly digest for Acme <Ltd>: Week to May 13');
    expect(email.text).toContain('Headcount: 42 (+2 on last week)');
    expect(email.text).toContain('▲ Engineering hires: 4');
    expect(email.text).toContain('rose 100% to 4');
    expect(email.text).toMatch(/See the chart: http.*\/dashboard\?layout=l1/);
    expect(email.html).toContain('Acme &lt;Ltd&gt;');
    expect(email.html).not.toContain('Acme <Ltd>');
  });

  it('carries the managing agency\'s name and logo on a client report (F4.2)', () => {
    const email = renderDigestEmail({ ...digest, agency: { name: 'Talent & Co', logoUrl: 'https://cdn.example.com/logo.png?a=1&b="x"' } });
    expect(email.subject).toBe('Talent & Co weekly report for Acme <Ltd>: Week to May 13');
    expect(email.text.split('\n')[0]).toBe('Prepared by Talent & Co');
    expect(email.html).toContain('src="https://cdn.example.com/logo.png?a=1&amp;b=&quot;x&quot;"');
    expect(email.html).toContain('Prepared by Talent &amp; Co');
  });

  it('says so when nothing moved', () => {
    expect(renderDigestEmail({ ...digest, changes: [] }).text).toContain('No metric moved noticeably');
  });
});

describe.skipIf(!hasTestDatabase)('weeklyDigestProcessor', () => {
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const ids: Record<string, string> = {};
  let member: string;

  beforeAll(async () => {
    const a = await createTestOrg(prisma, 'Digest job A');
    const b = await createTestOrg(prisma, 'Digest job B');
    const c = await createTestOrg(prisma, 'Digest job C');
    orgIds.push(a.id, b.id, c.id);
    const tag = randomUUID().slice(0, 8);
    member = `m-${tag}@test.koora`;
    userIds.push((await prisma.user.create({ data: { clerkId: `m-${tag}`, email: member, organisationId: a.id, memberships: { create: { organisationId: a.id } } } })).id);
    const make = async (key: string, organisationId: string, data: Record<string, unknown>) => {
      ids[key] = (await prisma.digestSettings.create({ data: { organisationId, enabled: true, dayOfWeek: 3, hour: 6, ...data } })).id;
    };
    await make('due', a.id, { recipients: [member, 'left@test.koora'], nextSendAt: new Date('2026-05-13T06:00:00Z') });
    await make('gone', b.id, { recipients: ['left@test.koora'], nextSendAt: new Date('2026-05-06T06:00:00Z') });
    await make('later', c.id, { recipients: [member], nextSendAt: new Date('2026-05-13T07:00:00Z') });
  });

  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
    for (const id of userIds) await prisma.user.delete({ where: { id } });
  });

  it('sends due digests once, to current members only, and moves the next send on', async () => {
    const sent: EmailMessage[] = [];
    const send = async (m: EmailMessage) => {
      sent.push(m);
      return { sent: true };
    };
    const result = await weeklyDigestProcessor(null, now, send);
    expect(result.sent).toEqual([orgIds[0]]);
    expect(result.skipped).toEqual([orgIds[1]]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([member]);
    expect(sent[0]!.subject).toContain('Digest job A');

    const due = await prisma.digestSettings.findUniqueOrThrow({ where: { id: ids.due! } });
    expect(due.nextSendAt?.toISOString()).toBe('2026-05-20T06:00:00.000Z');
    expect(due.lastSentAt?.toISOString()).toBe(now.toISOString());
    expect(due.lastStatus).toBe('Sent to 1 recipient.');
    const gone = await prisma.digestSettings.findUniqueOrThrow({ where: { id: ids.gone! } });
    expect(gone.lastSentAt).toBeNull();
    expect(gone.lastStatus).toMatch(/none of the recipients/);

    const again: EmailMessage[] = [];
    await weeklyDigestProcessor(null, now, async (m) => (again.push(m), { sent: true }));
    expect(again).toEqual([]);
  });

  it('records why when email is not set up', async () => {
    await prisma.digestSettings.update({ where: { id: ids.due! }, data: { nextSendAt: new Date('2026-05-13T06:00:00Z') } });
    const result = await weeklyDigestProcessor(null, now, async () => ({ sent: false, reason: 'not configured' }));
    expect(result.sent).toEqual([]);
    const due = await prisma.digestSettings.findUniqueOrThrow({ where: { id: ids.due! } });
    expect(due.lastStatus).toBe('Not sent: not configured.');
  });
});
