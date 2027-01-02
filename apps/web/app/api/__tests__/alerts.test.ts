import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeDefaultLayout } from '@koora/agent';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import { audit } from '@/lib/audit';

const session = vi.hoisted(() => ({ userId: '' }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => session }));

const send = (method: string, body?: unknown) =>
  new NextRequest('http://localhost/api/alerts', { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
async function answer(res: Response | Promise<Response>) {
  const r = await res;
  return { status: r.status, body: await r.json() };
}

/** Three people leave Engineering in the month before this one, whenever this runs. */
const now = new Date();
const lastMonth = (day: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day));

describe.skipIf(!hasTestDatabase)('alerts over the API (A1)', () => {
  let orgId = '';
  let owner = '';
  let viewer = '';
  const as = (clerkId: string) => {
    session.userId = clerkId;
  };
  const check = async () => answer((await import('../alerts/check/route')).POST());
  const fresh = async () => (await answer((await import('../alerts/route')).GET())).body.new as number;
  const own = async (body: unknown) => answer((await import('../alerts/route')).PATCH(send('PATCH', body)));
  const mute = async (body: unknown) => answer((await import('../alerts/mutes/route')).POST(send('POST', body)));
  const states = async (cards: unknown) => answer((await import('../alerts/cards/route')).POST(send('POST', { cards })));
  const records = async (id: string) => answer((await import('../alerts/[id]/records/route')).GET(send('GET'), { params: Promise.resolve({ id }) }));
  const attrition = { widgetType: 'kpi-attrition', config: {} };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Alert Routes')).id;
    await seedPeopleSample(prisma, orgId);
    // The sample ends in 2026: nobody else leaves near the months compared, so only these three can stand out.
    await prisma.employee.updateMany({ where: { organisationId: orgId, endDate: { gte: new Date('2024-01-01') } }, data: { endDate: null, status: 'ACTIVE' } });
    const going = await prisma.employee.findMany({ where: { organisationId: orgId, department: 'Engineering', status: 'ACTIVE' }, take: 3 });
    for (const [i, e] of going.entries()) await prisma.employee.update({ where: { id: e.id }, data: { status: 'INACTIVE', endDate: lastMonth(5 + i) } });
    const [o, v] = [await createTestUser(prisma, { organisationId: orgId, role: 'OWNER' }), await createTestUser(prisma, { organisationId: orgId, role: 'VIEWER' })];
    [owner, viewer] = await Promise.all([o, v].map(async (u) => (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).clerkId));
    await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: o.id, name: 'People', layoutConfig: makeDefaultLayout() as object } });
  });
  beforeEach(() => as(owner));
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('checks on request, but not twice in a minute', async () => {
    const first = await check();
    expect(first.status).toBe(200);
    expect(first.body.check.followed).toBeGreaterThan(3);
    expect(await fresh()).toBe(1);
    expect(await check()).toEqual({ status: 429, body: { error: 'Koora checked less than a minute ago. Try again in a moment.' } });
    await prisma.alertSettings.update({ where: { organisationId: orgId }, data: { lastCheckedAt: new Date(Date.now() - 61_000) } });
    expect((await check()).status).toBe(200);
  });

  it('keeps an alert new that came after the page was read, and never looks ahead', async () => {
    await own({ seenAt: new Date(Date.now() - 3_600_000).toISOString() });
    expect(await fresh()).toBe(1);
    const { body } = await own({ seenAt: '2099-01-01T00:00:00.000Z' });
    expect(Date.parse(body.seenAt)).toBeLessThanOrEqual(Date.now());
    expect(await fresh()).toBe(0);
    // Someone else has not seen it.
    as(viewer);
    expect(await fresh()).toBe(1);
  });

  it('turns a person\'s own emails on and off', async () => {
    as(viewer);
    const on = () => prisma.membership.findFirst({ where: { organisationId: orgId, role: 'VIEWER' }, select: { alertsEmailedAt: true } });
    expect(await own({ emails: true })).toEqual({ status: 200, body: { emails: true } });
    expect((await on())!.alertsEmailedAt).not.toBeNull();
    expect(await own({ emails: false })).toEqual({ status: 200, body: { emails: false } });
    expect((await on())!.alertsEmailedAt).toBeNull();
    for (const bad of [{}, { emails: 'yes' }, { seenAt: 'yesterday' }, { emails: true, seenAt: now.toISOString() }]) expect((await own(bad)).status).toBe(422);
  });

  it('mutes from a card, from an alert, and brings back by key', async () => {
    as(viewer);
    const cards = [{ id: 'a', ...attrition }, { id: 'b', widgetType: 'kpi-hires', config: {} }, { id: 'c', widgetType: 'no-such-card', config: {} }];
    expect((await states(cards)).body.states).toEqual({ a: 'on', b: 'on', c: 'never' });
    expect(await mute({ card: attrition, muted: true })).toEqual({ status: 200, body: { muted: true, labels: ['People leaving'] } });
    expect((await states(cards)).body.states).toEqual({ a: 'muted', b: 'on', c: 'never' });
    expect(await fresh()).toBe(0);
    expect(await mute({ key: 'leavers', muted: false })).toEqual({ status: 200, body: { muted: false } });
    expect(await fresh()).toBe(1);

    const alert = await prisma.alert.findFirstOrThrow({ where: { organisationId: orgId } });
    expect((await mute({ alert: alert.id, muted: true })).body.labels).toEqual(['People leaving']);
    expect(await fresh()).toBe(0);
    await mute({ alert: alert.id, muted: false });

    expect((await mute({ alert: 'not-there', muted: true })).status).toBe(404);
    expect((await mute({ card: { widgetType: 'no-such-card', config: {} }, muted: true })).status).toBe(409);
    for (const bad of [{ muted: true }, { key: 'leavers', muted: true }, { card: attrition }]) expect((await mute(bad)).status).toBe(422);
  });

  it('names the people only to Owners and Admins, and only of their own organisation', async () => {
    const { id } = await prisma.alert.findFirstOrThrow({ where: { organisationId: orgId } });
    const list = await records(id);
    expect([list.status, list.body.total, list.body.rows.length]).toEqual([200, 3, 3]);
    as(viewer);
    expect((await records(id)).status).toBe(403);

    const other = (await createTestOrg(prisma, 'Elsewhere')).id;
    try {
      const stranger = await createTestUser(prisma, { organisationId: other, role: 'OWNER' });
      as((await prisma.user.findUniqueOrThrow({ where: { id: stranger.id } })).clerkId);
      expect((await records(id)).status).toBe(404);
      expect((await mute({ alert: id, muted: true })).status).toBe(404);
      expect(await fresh()).toBe(0);
    } finally {
      await deleteTestOrg(prisma, other);
    }
  });

  it('changes the sensitivity for everyone, and records who did', async () => {
    const set = async (sensitivity: string) => answer((await import('../alerts/settings/route')).PUT(send('PUT', { sensitivity })));
    const { status, body } = await set('more');
    expect([status, body.sensitivity]).toEqual([200, 'more']);
    expect(await prisma.alertSettings.findUnique({ where: { organisationId: orgId } })).toMatchObject({ sensitivity: 'more' });
    expect(vi.mocked(audit).mock.lastCall?.slice(1)).toEqual(['org.alerts', undefined, { sensitivity: 'more' }]);
    expect((await set('loud')).status).toBe(422);
  });
});
