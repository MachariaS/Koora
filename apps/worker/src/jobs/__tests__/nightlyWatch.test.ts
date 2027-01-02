import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import { checkAlerts, listAlerts, setAlertEmails } from '@koora/agent';
import type { EmailMessage } from '../../lib/email.js';
import { nightlyWatchProcessor, renderAlertEmail } from '../nightlyWatch.js';

const alert = (n: number) => ({ id: `a${n}`, title: `Alert ${n}`, detail: 'Never more than 1 in a month.' });
const email = { membershipId: 'm', to: 'someone@test.koora', organisationName: 'Mara\nFoods <b>', alerts: [alert(1)], more: 0, upTo: new Date(0) };

describe('the email about new alerts', () => {
  it('says what one alert is in the subject, and how many there are otherwise', () => {
    expect(renderAlertEmail(email).subject).toBe('Mara Foods <b>: Alert 1');
    const many = renderAlertEmail({ ...email, alerts: [alert(1), alert(2)], more: 3 });
    expect(many.subject).toBe('Mara Foods <b>: 5 new alerts');
    expect(many.text).toContain('And 3 more in Koora');
  });

  it('links each alert and puts no markup of its own in', () => {
    const { text, html } = renderAlertEmail(email);
    expect(text).toContain('/alerts?alert=a1');
    expect(html).toContain('/alerts?alert=a1');
    expect(html).toContain('Foods &lt;b&gt;');
  });
});

describe.skipIf(!hasTestDatabase)('the nightly watch', () => {
  let orgId = '';
  let ownerId = '';
  let to = '';
  const night = (day: string) => new Date(`${day}T02:20:00.000Z`);
  /** Other organisations of the test database are checked too: only this one's emails count. */
  const run = async (day: string, sent: EmailMessage[] = [], outcome = { sent: true }) => {
    await nightlyWatchProcessor(null, night(day), async (m) => (sent.push(m), outcome), async (id, now) => (id === orgId ? checkAlerts(id, now) : { cards: 0, followed: 0, leftOut: [] }));
    return sent.filter((m) => m.to.includes(to));
  };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Watched Org')).id;
    await seedPeopleSample(prisma, orgId);
    const owner = await createTestUser(prisma, { organisationId: orgId, role: 'OWNER' });
    [ownerId, to] = [owner.id, owner.email];
    const widgets = [{ id: 'w1', widgetType: 'kpi-attrition', x: 0, y: 0, w: 3, h: 2, config: {} }];
    await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: ownerId, name: 'People', layoutConfig: { widgets } } });
    await setAlertEmails({ id: ownerId, organisationId: orgId, role: 'OWNER' }, true, night('2027-01-01'));
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('is silent while nothing stands out, and emails once when something does', async () => {
    expect(await run('2027-01-01')).toEqual([]);
    const staying = await prisma.employee.findMany({ where: { organisationId: orgId, department: 'Engineering', status: 'ACTIVE' }, take: 3 });
    await prisma.employee.updateMany({ where: { id: { in: staying.map((e) => e.id) } }, data: { status: 'INACTIVE', endDate: new Date('2026-12-18') } });
    // The same morning again: it was already checked.
    expect(await run('2027-01-01')).toEqual([]);

    // The email service is down: it goes out the night after.
    expect(await run('2027-01-02', [], { sent: false })).toHaveLength(1);
    const sent = await run('2027-01-03');
    expect(sent).toMatchObject([{ to: [to], subject: expect.stringContaining('3 people left Engineering in December 2026'), idempotencyKey: expect.stringMatching(/^alerts-/) }]);
    for (const e of staying) expect(sent[0]!.text + sent[0]!.html).not.toContain(e.fullName);
    expect(await run('2027-01-04')).toEqual([]);
    expect((await listAlerts({ id: ownerId, organisationId: orgId, role: 'OWNER' })).alerts).toHaveLength(1);
  });

  it('tries a check that failed again the next hour, and goes on with the others', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const at = new Date('2027-01-05T02:20:00.000Z');
    const broken = await nightlyWatchProcessor(null, at, async () => ({ sent: true }), async (id) => {
      if (id === orgId) throw new Error('The database is away\nsecret details');
      return { cards: 0, followed: 0, leftOut: [] };
    });
    expect(broken.failed).toBe(1);
    expect(log).toHaveBeenCalledWith(`[nightly-watch] ${orgId}: The database is away`);
    log.mockRestore();
    const checked: string[] = [];
    await nightlyWatchProcessor(null, new Date('2027-01-05T03:20:00.000Z'), async () => ({ sent: true }), async (id) => (checked.push(id), { cards: 0, followed: 0, leftOut: [] }));
    expect(checked).toContain(orgId);
  });
});
