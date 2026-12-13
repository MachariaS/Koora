import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedAnalyticsOrg, seedNoiseOrg } from '../../../analytics/src/__tests__/fixtures';
import type { ChangeItem } from '../layout';
import { applyVersion, proposeVersion, undoVersion } from '../versions';
import { buildDigest, digestSettingsSchema, getDigestSettings, nextWeeklyTime, saveDigestSettings } from '../digest';

describe('nextWeeklyTime', () => {
  const wed = new Date('2026-05-13T05:30:00Z'); // a Wednesday
  it('finds the next matching day and hour, strictly after now', () => {
    expect(nextWeeklyTime(3, 6, wed).toISOString()).toBe('2026-05-13T06:00:00.000Z');
    expect(nextWeeklyTime(3, 5, wed).toISOString()).toBe('2026-05-20T05:00:00.000Z');
    expect(nextWeeklyTime(1, 6, wed).toISOString()).toBe('2026-05-18T06:00:00.000Z');
    expect(nextWeeklyTime(0, 0, wed).toISOString()).toBe('2026-05-17T00:00:00.000Z');
  });
});

describe('digestSettingsSchema', () => {
  it('needs a recipient when enabled, and real addresses', () => {
    expect(digestSettingsSchema.safeParse({ enabled: true, dayOfWeek: 1, hour: 6, recipients: [] }).success).toBe(false);
    expect(digestSettingsSchema.safeParse({ enabled: false, dayOfWeek: 1, hour: 6, recipients: [] }).success).toBe(true);
    expect(digestSettingsSchema.safeParse({ enabled: true, dayOfWeek: 7, hour: 6, recipients: ['a@b.co'] }).success).toBe(false);
    expect(digestSettingsSchema.safeParse({ enabled: true, dayOfWeek: 1, hour: 6, recipients: ['nope'] }).success).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('digest settings', () => {
  let orgId: string;
  let otherOrgId: string;
  let userId: string;
  let otherUserId: string;
  let layoutId: string;
  let email: string;
  let otherEmail: string;

  const report = (id: string, dayOfWeek: number, recipients: string[]): ChangeItem => ({ id, kind: 'schedule_report', report: { dayOfWeek, recipients } });
  const propose = (items: ChangeItem[]) =>
    proposeVersion({ organisationId: orgId, userId, layoutId, prompt: 'Email me a weekly digest', message: '', items });

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Digest')).id;
    otherOrgId = (await createTestOrg(prisma, 'Digest other')).id;
    const tag = randomUUID().slice(0, 8);
    email = `d-${tag}@test.koora`;
    otherEmail = `o-${tag}@test.koora`;
    userId = (await prisma.user.create({ data: { clerkId: `d-${tag}`, email, organisationId: orgId, memberships: { create: { organisationId: orgId } } } })).id;
    otherUserId = (await prisma.user.create({ data: { clerkId: `o-${tag}`, email: otherEmail, organisationId: otherOrgId, memberships: { create: { organisationId: otherOrgId } } } })).id;
    layoutId = (
      await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: userId, name: 'Main', layoutConfig: { widgets: [] } } })
    ).id;
  });

  afterAll(async () => {
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
    for (const id of [userId, otherUserId]) if (id) await prisma.user.delete({ where: { id } });
  });

  it('starts off, and lists only its own members as possible recipients', async () => {
    const view = await getDigestSettings(orgId);
    expect(view).toMatchObject({ enabled: false, recipients: [], nextSendAt: null });
    expect(view.members.map((m) => m.email)).toEqual([email]);
  });

  it('refuses recipients from another organisation', async () => {
    await expect(saveDigestSettings(orgId, userId, { enabled: true, dayOfWeek: 1, hour: 6, recipients: [otherEmail] })).rejects.toThrow(/Only Koora users/);
    expect((await getDigestSettings(orgId)).enabled).toBe(false);
  });

  it('saves settings and schedules the next send', async () => {
    const now = new Date('2026-05-13T05:30:00Z');
    const view = await saveDigestSettings(orgId, userId, { enabled: true, dayOfWeek: 3, hour: 6, recipients: [email.toUpperCase()] }, now);
    expect(view).toMatchObject({ enabled: true, dayOfWeek: 3, hour: 6, recipients: [email], nextSendAt: '2026-05-13T06:00:00.000Z' });
    expect((await getDigestSettings(otherOrgId)).enabled).toBe(false);
    await saveDigestSettings(orgId, userId, { enabled: false, dayOfWeek: 1, hour: 6, recipients: [] });
  });

  it('applies an approved schedule_report and undo restores the settings before it', async () => {
    const version = await propose([report('report:1', 5, [email])]);
    expect(version.items[0]!.applicable).toBe(true);
    expect((await getDigestSettings(orgId)).enabled).toBe(false);

    await applyVersion({ organisationId: orgId, userId, versionId: version.id });
    expect(await getDigestSettings(orgId)).toMatchObject({ enabled: true, dayOfWeek: 5, recipients: [email] });

    await undoVersion({ organisationId: orgId, userId, versionId: version.id });
    expect(await getDigestSettings(orgId)).toMatchObject({ enabled: false, dayOfWeek: 1, recipients: [], nextSendAt: null });
  });

  it('leaves settings alone on undo once a person has changed them', async () => {
    const version = await propose([report('report:2', 2, [email])]);
    await applyVersion({ organisationId: orgId, userId, versionId: version.id });
    await saveDigestSettings(orgId, userId, { enabled: true, dayOfWeek: 4, hour: 9, recipients: [email] });
    await undoVersion({ organisationId: orgId, userId, versionId: version.id });
    expect(await getDigestSettings(orgId)).toMatchObject({ enabled: true, dayOfWeek: 4, hour: 9 });
  });

  it('refuses to apply a proposal naming someone outside the organisation', async () => {
    const version = await propose([report('report:3', 1, [otherEmail])]);
    await expect(applyVersion({ organisationId: orgId, userId, versionId: version.id })).rejects.toThrow(/Only Koora users/);
  });
});

describe.skipIf(!hasTestDatabase)('buildDigest', () => {
  let orgId: string;
  let noiseOrgId: string;
  let layoutId: string;
  let userId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
    const tag = randomUUID().slice(0, 8);
    userId = (await prisma.user.create({ data: { clerkId: `b-${tag}`, email: `b-${tag}@test.koora`, organisationId: orgId, memberships: { create: { organisationId: orgId } } } })).id;
    const engineeringHiresYear = {
      field: 'employee.count',
      aggregation: 'count',
      filters: [{ field: 'employee.department', operator: 'equals', value: 'Engineering' }],
      rateFilters: [],
      dateField: 'employee.startDate',
      dateWindow: 'last_365',
    };
    layoutId = (
      await prisma.dashboardLayout.create({
        data: {
          organisationId: orgId,
          createdByUserId: userId,
          name: 'Hiring',
          layoutConfig: {
            widgets: [{ id: 'w1', widgetType: 'custom-card', config: { title: 'Engineering hires', metricConfig: engineeringHiresYear } }],
          },
        },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
    if (userId) await prisma.user.delete({ where: { id: userId } });
  });

  it('lists the biggest moves with an explanation and a link, and no people', async () => {
    const digest = await buildDigest(orgId);
    expect(digest.organisationName).toBe('Analytics Fixture Org');
    // Five active on the day; E Six started 5 days ago, so four a week ago.
    expect(digest.headline).toMatchObject({ label: 'Headcount', value: 5, previousValue: 4, change: 1 });
    expect(digest.changes.length).toBeGreaterThan(0);
    expect(digest.changes.length).toBeLessThanOrEqual(5);

    const card = digest.changes.find((c) => c.label === 'Engineering hires');
    expect(card).toMatchObject({ value: 2, previousValue: 1, changePercent: 100, direction: 'up', link: `/dashboard?layout=${layoutId}` });
    expect(card!.explanation).toMatch(/^Engineering hires rose 100% to 2, against 1 in the previous year\./);
    expect(card!.explanation).toMatch(/Most of it came from Engineering/);

    const sorted = digest.changes.map((c) => Math.abs(c.changePercent));
    expect(sorted).toEqual([...sorted].sort((a, b) => b - a));
    const text = JSON.stringify(digest);
    for (const name of ['E One', 'E Two', 'E Five', 'E Six', 'Noise', 'Candidate']) expect(text).not.toContain(name);
  });
});
