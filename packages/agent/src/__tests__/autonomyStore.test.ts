import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { addMembership, prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  createTask,
  deleteTask,
  dueTaskIds,
  getAutonomy,
  isTaskDue,
  listTasks,
  runScheduledTask,
  updateAutonomy,
  updateTask,
} from '../autonomyStore';
import { listVersions, VersionError } from '../versions';
import type { LayoutConfig, WidgetInstance } from '../widgets';
import { scriptedClient } from './helpers';

const w = (id: string, widgetType = 'kpi-headcount', x = 0): WidgetInstance => ({
  id,
  widgetType,
  x,
  y: 0,
  w: 3,
  h: 2,
  config: {},
});

describe('isTaskDue', () => {
  const base = { enabled: true, cadence: 'WEEKLY' as const, dayOfWeek: 1, hour: 6, lastRunAt: null };
  const monday6 = new Date('2026-12-14T06:10:00Z');

  it('runs weekly tasks on their day and hour only', () => {
    expect(isTaskDue(base, monday6)).toBe(true);
    expect(isTaskDue(base, new Date('2026-12-15T06:10:00Z'))).toBe(false);
    expect(isTaskDue(base, new Date('2026-12-14T07:10:00Z'))).toBe(false);
  });

  it('runs daily tasks every day, never twice in one hour, never when disabled', () => {
    expect(isTaskDue({ ...base, cadence: 'DAILY' }, new Date('2026-12-16T06:00:00Z'))).toBe(true);
    expect(isTaskDue({ ...base, lastRunAt: new Date('2026-12-14T06:01:00Z') }, monday6)).toBe(false);
    expect(isTaskDue({ ...base, enabled: false }, monday6)).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('autonomy settings and scheduled tasks', () => {
  let orgId: string;
  let otherOrgId: string;
  let ownerId: string;
  let memberId: string;
  let outsiderId: string;
  let layoutId: string;
  let otherLayoutId: string;

  async function user(organisationId: string, role: 'OWNER' | 'MEMBER') {
    const tag = randomUUID().slice(0, 8);
    return (
      await prisma.user.create({ data: { clerkId: `a-${tag}`, email: `a-${tag}@test.koora`, organisationId, role, memberships: { create: { organisationId, role } } } })
    ).id;
  }

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Autonomy')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other')).id;
    ownerId = await user(orgId, 'OWNER');
    memberId = await user(orgId, 'MEMBER');
    outsiderId = await user(otherOrgId, 'OWNER');
    layoutId = (
      await prisma.dashboardLayout.create({
        data: { organisationId: orgId, createdByUserId: ownerId, name: 'Main', layoutConfig: { widgets: [w('a'), w('b', 'kpi-attrition', 3)] } as object },
      })
    ).id;
    otherLayoutId = (
      await prisma.dashboardLayout.create({
        data: { organisationId: otherOrgId, createdByUserId: outsiderId, name: 'Theirs', layoutConfig: { widgets: [] } },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, memberId, outsiderId].filter(Boolean) } } });
  });

  it('defaults to Ask first and lets members choose within the maximum', async () => {
    expect(await getAutonomy(orgId, memberId)).toEqual({
      level: 'ASK_FIRST',
      userLevel: null,
      orgDefault: 'ASK_FIRST',
      orgMax: 'SCHEDULED',
    });
    const s = await updateAutonomy({ organisationId: orgId, userId: memberId, role: 'MEMBER' }, { userLevel: 'AUTO_WITH_UNDO' });
    expect(s.level).toBe('AUTO_WITH_UNDO');
  });

  it('lets only owners and admins change the org default and maximum', async () => {
    await expect(
      updateAutonomy({ organisationId: orgId, userId: memberId, role: 'MEMBER' }, { orgMax: 'SCHEDULED' }),
    ).rejects.toMatchObject({ status: 403 });

    // Lowering the maximum caps everyone, and pulls the default down with it.
    const owner = await updateAutonomy({ organisationId: orgId, userId: ownerId, role: 'OWNER' }, { orgMax: 'SUGGEST' });
    expect(owner).toMatchObject({ orgMax: 'SUGGEST', orgDefault: 'SUGGEST', level: 'SUGGEST' });
    expect((await getAutonomy(orgId, memberId)).level).toBe('SUGGEST');
    await expect(
      updateAutonomy({ organisationId: orgId, userId: memberId, role: 'MEMBER' }, { userLevel: 'ASK_FIRST' }),
    ).rejects.toBeInstanceOf(VersionError);

    await updateAutonomy(
      { organisationId: orgId, userId: ownerId, role: 'OWNER' },
      { orgMax: 'SCHEDULED', orgDefault: 'ASK_FIRST' },
    );
    await expect(
      updateAutonomy({ organisationId: orgId, userId: ownerId, role: 'OWNER' }, { orgDefault: 'SCHEDULED', orgMax: 'AUTO_WITH_UNDO' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('never reads or changes another organisation’s settings', async () => {
    await expect(getAutonomy(orgId, outsiderId)).rejects.toMatchObject({ status: 404 });
    await updateAutonomy({ organisationId: otherOrgId, userId: outsiderId, role: 'OWNER' }, { orgMax: 'ASK_FIRST' });
    expect((await getAutonomy(orgId, ownerId)).orgMax).toBe('SCHEDULED');
  });

  it('allows tasks only at the Scheduled level, on the caller’s own dashboards', async () => {
    const input = { layoutId, prompt: 'Flag empty widgets', cadence: 'WEEKLY' as const, dayOfWeek: 1, hour: 6 };
    await expect(createTask({ organisationId: orgId, userId: ownerId }, input)).rejects.toMatchObject({ status: 403 });

    await updateAutonomy({ organisationId: orgId, userId: ownerId, role: 'OWNER' }, { userLevel: 'SCHEDULED' });
    await expect(
      createTask({ organisationId: orgId, userId: ownerId }, { ...input, layoutId: otherLayoutId }),
    ).rejects.toMatchObject({ status: 404 });

    const task = await createTask({ organisationId: orgId, userId: ownerId }, input);
    expect(task).toMatchObject({ layoutName: 'Main', enabled: true, lastRunAt: null });
    expect(await listTasks(orgId, ownerId)).toHaveLength(1);
    expect(await listTasks(orgId, memberId)).toHaveLength(0);

    // Neither a colleague nor another organisation can touch it.
    await expect(updateTask({ organisationId: orgId, userId: memberId }, task.id, { enabled: false })).rejects.toMatchObject({
      status: 404,
    });
    await expect(deleteTask({ organisationId: otherOrgId, userId: outsiderId }, task.id)).rejects.toMatchObject({
      status: 404,
    });

    expect((await updateTask({ organisationId: orgId, userId: ownerId }, task.id, { hour: 7 })).hour).toBe(7);
    expect(await dueTaskIds(new Date('2026-12-14T07:05:00Z'))).toContain(task.id);
    await deleteTask({ organisationId: orgId, userId: ownerId }, task.id);
    expect(await listTasks(orgId, ownerId)).toHaveLength(0);
  });

  it('runs a task: applies safe changes, leaves removals for review in history', async () => {
    const task = await createTask(
      { organisationId: orgId, userId: ownerId },
      { layoutId, prompt: 'Swap attrition for hires', cadence: 'DAILY', hour: 6 },
    );
    const { client } = scriptedClient([
      {
        calls: [
          { name: 'add_widget', args: { widgetType: 'kpi-hires' } },
          { name: 'remove_widget', args: { widgetId: 'b' } },
        ],
      },
      { content: 'Added hires; removing attrition needs your review.' },
    ]);

    const result = await runScheduledTask(task.id, { client, model: 'test', now: new Date('2026-12-14T06:00:00Z') });
    expect(result.status).toBe('applied');
    expect(result.message).toBe('Ran: applied 1 change, 1 waiting for review.');

    const saved = await prisma.dashboardLayout.findUniqueOrThrow({ where: { id: layoutId } });
    const widgets = (saved.layoutConfig as unknown as LayoutConfig).widgets;
    expect(widgets.map((x) => x.widgetType).sort()).toEqual(['kpi-attrition', 'kpi-headcount', 'kpi-hires']);

    const [version] = await listVersions(orgId, layoutId);
    expect(version).toMatchObject({ id: result.versionId, taskId: task.id, status: 'PARTIAL' });
    expect(version!.pendingItemIds).toEqual(['remove:b']);

    const stored = await prisma.agentTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(stored.lastStatus).toBe(result.message);
    expect(stored.lastVersionId).toBe(result.versionId);
  });

  it('skips a task once its owner drops below Scheduled', async () => {
    const task = await prisma.agentTask.findFirstOrThrow({ where: { userId: ownerId } });
    await updateAutonomy({ organisationId: orgId, userId: ownerId, role: 'OWNER' }, { userLevel: 'ASK_FIRST' });
    const { client, create } = scriptedClient([{ content: 'unused' }]);
    const result = await runScheduledTask(task.id, { client, model: 'test' });
    expect(result.status).toBe('skipped');
    expect(create).not.toHaveBeenCalled();
  });

  it('runs while the owner works in another organisation, and stops once they leave this one (F4.2)', async () => {
    const task = await prisma.agentTask.findFirstOrThrow({ where: { userId: ownerId } });
    await updateAutonomy({ organisationId: orgId, userId: ownerId, role: 'OWNER' }, { userLevel: 'SCHEDULED' });
    await addMembership(prisma, ownerId, otherOrgId, 'MEMBER', { activate: true });

    const away = scriptedClient([{ content: 'Nothing to change.' }]);
    expect((await runScheduledTask(task.id, { client: away.client, model: 'test' })).status).not.toBe('skipped');
    expect(away.create).toHaveBeenCalled();

    // A Viewer changes no dashboards (O3), so their task stops too.
    await prisma.membership.update({ where: { userId_organisationId: { userId: ownerId, organisationId: orgId } }, data: { role: 'VIEWER' } });
    const viewer = scriptedClient([{ content: 'unused' }]);
    expect(await runScheduledTask(task.id, { client: viewer.client, model: 'test' })).toMatchObject({
      status: 'skipped',
      message: 'Skipped: the task owner is now a Viewer.',
    });
    expect(viewer.create).not.toHaveBeenCalled();

    await prisma.membership.delete({ where: { userId_organisationId: { userId: ownerId, organisationId: orgId } } });
    const gone = scriptedClient([{ content: 'unused' }]);
    const result = await runScheduledTask(task.id, { client: gone.client, model: 'test' });
    expect(result).toMatchObject({ status: 'skipped', message: 'Skipped: the task owner left the organisation.' });
    expect(gone.create).not.toHaveBeenCalled();
  });
});
