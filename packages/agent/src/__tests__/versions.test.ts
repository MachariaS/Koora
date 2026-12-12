import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { diffLayouts, type ChangeItem } from '../layout';
import type { LayoutConfig, WidgetInstance } from '../widgets';
import {
  applyVersion,
  getVersion,
  listVersions,
  proposeVersion,
  rejectVersion,
  undoVersion,
  VersionError,
} from '../versions';

const w = (id: string, widgetType: string, x = 0, config = {}): WidgetInstance => ({
  id,
  widgetType,
  x,
  y: 0,
  w: 3,
  h: 2,
  config,
});

describe.skipIf(!hasTestDatabase)('dashboard versions', () => {
  let orgId: string;
  let otherOrgId: string;
  let userId: string;
  let otherUserId: string;

  async function makeLayout(widgets: WidgetInstance[], organisationId = orgId, owner = userId) {
    return prisma.dashboardLayout.create({
      data: { organisationId, createdByUserId: owner, name: 'Main', layoutConfig: { widgets } as object },
    });
  }

  async function savedWidgets(layoutId: string): Promise<WidgetInstance[]> {
    const l = await prisma.dashboardLayout.findUniqueOrThrow({ where: { id: layoutId } });
    return (l.layoutConfig as unknown as LayoutConfig).widgets;
  }

  function changes(before: WidgetInstance[], after: WidgetInstance[]): ChangeItem[] {
    return diffLayouts({ widgets: before }, { widgets: after });
  }

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Versions')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other')).id;
    const tag = randomUUID().slice(0, 8);
    userId = (
      await prisma.user.create({ data: { clerkId: `c-${tag}`, email: `v-${tag}@test.koora`, organisationId: orgId } })
    ).id;
    otherUserId = (
      await prisma.user.create({ data: { clerkId: `o-${tag}`, email: `o-${tag}@test.koora`, organisationId: otherOrgId } })
    ).id;
  });

  afterAll(async () => {
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId].filter(Boolean) } } });
  });

  it('applies some changes, then the rest, recording the prompt and author', async () => {
    const before = [w('a', 'kpi-headcount'), w('b', 'kpi-attrition', 3)];
    const layout = await makeLayout(before);
    const after = [w('a', 'kpi-headcount', 0, { title: 'People' }), w('c', 'kpi-hires', 6)];
    const items = changes(before, after);
    expect(items.map((i) => i.id).sort()).toEqual(['add:c', 'remove:b', 'update:a']);

    const proposed = await proposeVersion({
      organisationId: orgId,
      userId,
      layoutId: layout.id,
      prompt: 'Tidy my dashboard',
      message: 'Renamed headcount, swapped attrition for hires.',
      items,
    });
    expect(proposed.status).toBe('PROPOSED');
    expect(proposed.pendingItemIds).toHaveLength(3);
    expect(await listVersions(orgId, layout.id)).toHaveLength(0); // proposals are not history yet

    const first = await applyVersion({ organisationId: orgId, userId, versionId: proposed.id, itemIds: ['add:c'] });
    expect(first.version.status).toBe('PARTIAL');
    expect(first.version.pendingItemIds.sort()).toEqual(['remove:b', 'update:a']);
    expect((await savedWidgets(layout.id)).map((x) => x.id).sort()).toEqual(['a', 'b', 'c']);

    const second = await applyVersion({ organisationId: orgId, userId, versionId: proposed.id });
    expect(second.version.status).toBe('APPLIED');
    const saved = await savedWidgets(layout.id);
    expect(saved.map((x) => x.id).sort()).toEqual(['a', 'c']);
    expect(saved.find((x) => x.id === 'a')?.config).toEqual({ title: 'People' });

    const row = await prisma.dashboardVersion.findUniqueOrThrow({ where: { id: proposed.id } });
    expect(row.authorType).toBe('AGENT');
    expect(row.prompt).toBe('Tidy my dashboard');
    expect(row.userId).toBe(userId);

    const history = await listVersions(orgId, layout.id);
    expect(history.map((v) => v.id)).toEqual([proposed.id]);

    await expect(applyVersion({ organisationId: orgId, userId, versionId: proposed.id })).rejects.toThrow(VersionError);
  });

  it('undoes after a reload and keeps edits made since', async () => {
    const before = [w('a', 'kpi-headcount')];
    const layout = await makeLayout(before);
    const after = [w('a', 'kpi-headcount', 0, { dateRange: '90d' }), w('n', 'chart-pipeline-funnel', 3)];
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: layout.id, prompt: 'Add a funnel', message: '', items: changes(before, after),
    });
    await applyVersion({ organisationId: orgId, userId, versionId: proposed.id });

    // Someone adds a widget by hand afterwards.
    const edited = [...(await savedWidgets(layout.id)), w('manual', 'kpi-hires', 9)];
    await prisma.dashboardLayout.update({ where: { id: layout.id }, data: { layoutConfig: { widgets: edited } as object } });

    // Undo uses only what is stored: no client state.
    const undone = await undoVersion({ organisationId: orgId, userId, versionId: proposed.id });
    expect(undone.version.status).toBe('UNDONE');
    const saved = await savedWidgets(layout.id);
    expect(saved.map((x) => x.id).sort()).toEqual(['a', 'manual']);
    expect(saved.find((x) => x.id === 'a')?.config).toEqual({});

    await expect(undoVersion({ organisationId: orgId, userId, versionId: proposed.id })).rejects.toThrow(VersionError);
  });

  it('undo restores a removed widget', async () => {
    const before = [w('a', 'kpi-headcount'), w('b', 'kpi-attrition', 3)];
    const layout = await makeLayout(before);
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: layout.id, prompt: 'Drop attrition', message: '',
      items: changes(before, [before[0]!]),
    });
    await applyVersion({ organisationId: orgId, userId, versionId: proposed.id });
    expect((await savedWidgets(layout.id)).map((x) => x.id)).toEqual(['a']);
    await undoVersion({ organisationId: orgId, userId, versionId: proposed.id });
    expect((await savedWidgets(layout.id)).map((x) => x.id).sort()).toEqual(['a', 'b']);
  });

  it('rejects a proposal without touching the dashboard', async () => {
    const before = [w('a', 'kpi-headcount')];
    const layout = await makeLayout(before);
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: layout.id, prompt: 'x', message: '',
      items: changes(before, []),
    });
    const rejected = await rejectVersion(orgId, proposed.id);
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.pendingItemIds).toEqual([]);
    expect((await savedWidgets(layout.id)).map((x) => x.id)).toEqual(['a']);
    await expect(applyVersion({ organisationId: orgId, userId, versionId: proposed.id })).rejects.toThrow(VersionError);
  });

  it('creates the dashboard the agent named when applied', async () => {
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: null, prompt: 'Build a recruitment dashboard', message: 'Built it.',
      items: changes([], [w('h', 'kpi-hires'), w('f', 'chart-pipeline-funnel', 3)]),
      newDashboardName: 'Recruitment',
    });
    const applied = await applyVersion({
      organisationId: orgId, userId, versionId: proposed.id, widgets: [w('ignored', 'kpi-headcount')],
    });
    expect(applied.created).toBe(true);
    expect(applied.layout.name).toBe('Recruitment');
    expect(applied.layout.layoutConfig.widgets.map((x) => x.id).sort()).toEqual(['f', 'h']);
    expect((await getVersion(orgId, proposed.id)).layoutId).toBe(applied.layout.id);
  });

  it('keeps unsaved canvas widgets on a first save', async () => {
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: null, prompt: 'Add hires', message: '',
      items: changes([], [w('h', 'kpi-hires', 3)]),
    });
    const applied = await applyVersion({
      organisationId: orgId, userId, versionId: proposed.id, widgets: [w('draft', 'kpi-headcount')],
    });
    expect(applied.layout.layoutConfig.widgets.map((x) => x.id).sort()).toEqual(['draft', 'h']);
  });

  it('marks an empty run closed with nothing to review', async () => {
    const proposed = await proposeVersion({
      organisationId: orgId, userId, layoutId: null, prompt: 'What is our headcount?', message: 'It is 4.', items: [],
    });
    expect(proposed.status).toBe('REJECTED');
    expect(proposed.pendingItemIds).toEqual([]);
  });

  describe('organisation isolation', () => {
    it("refuses another organisation's version and layout", async () => {
      const layout = await makeLayout([w('a', 'kpi-headcount')]);
      const proposed = await proposeVersion({
        organisationId: orgId, userId, layoutId: layout.id, prompt: 'x', message: '',
        items: changes([w('a', 'kpi-headcount')], []),
      });

      await expect(getVersion(otherOrgId, proposed.id)).rejects.toMatchObject({ status: 404 });
      await expect(
        applyVersion({ organisationId: otherOrgId, userId: otherUserId, versionId: proposed.id }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(rejectVersion(otherOrgId, proposed.id)).rejects.toMatchObject({ status: 404 });
      await expect(
        undoVersion({ organisationId: otherOrgId, userId: otherUserId, versionId: proposed.id }),
      ).rejects.toMatchObject({ status: 404 });
      expect(await listVersions(otherOrgId, layout.id)).toEqual([]);

      // Proposing against another organisation's dashboard fails too.
      await expect(
        proposeVersion({
          organisationId: otherOrgId, userId: otherUserId, layoutId: layout.id, prompt: 'x', message: '', items: [],
        }),
      ).rejects.toMatchObject({ status: 404 });

      expect((await savedWidgets(layout.id)).map((x) => x.id)).toEqual(['a']);
    });

    it("won't apply onto another organisation's dashboard passed as the target", async () => {
      const foreign = await makeLayout([w('z', 'kpi-headcount')], otherOrgId, otherUserId);
      const proposed = await proposeVersion({
        organisationId: orgId, userId, layoutId: null, prompt: 'x', message: '',
        items: changes([], [w('h', 'kpi-hires')]),
      });
      await expect(
        applyVersion({ organisationId: orgId, userId, versionId: proposed.id, layoutId: foreign.id }),
      ).rejects.toMatchObject({ status: 404 });
      expect((await savedWidgets(foreign.id)).map((x) => x.id)).toEqual(['z']);
    });
  });
});
