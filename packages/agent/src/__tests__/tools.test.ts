import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedAnalyticsOrg, seedNoiseOrg } from '../../../analytics/src/__tests__/fixtures';
import { buildTools, type AgentContext } from '../tools';
import type { LayoutConfig } from '../widgets';

function makeCtx(organisationId: string, layout: LayoutConfig = { widgets: [] }, memberEmails: string[] = []): AgentContext {
  let n = 0;
  return { organisationId, layout, proposals: [], orgMetrics: [], memberEmails, nextId: (p) => `${p}-${++n}` };
}

function tool(ctx: AgentContext, name: string) {
  const t = buildTools(ctx).find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return (args: unknown = {}) => t.execute(args) as Promise<Record<string, unknown>>;
}

describe.skipIf(!hasTestDatabase)('agent tools', () => {
  let orgId: string;
  let noiseOrgId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('list_datasets counts only the organisation’s own records', async () => {
    const result = await tool(makeCtx(orgId), 'list_datasets')();
    expect(result.datasets).toEqual([
      { model: 'employee', records: 6 },
      { model: 'pipelineRole', records: 4 },
      { model: 'application', records: 5 },
      { model: 'offer', records: 4 },
    ]);
  });

  it('run_metric is scoped to the organisation and supports overrides', async () => {
    const run = tool(makeCtx(orgId), 'run_metric');
    expect((await run({ metricKey: 'active-headcount' })).value).toBe(5);
    const byDept = await run({ metricKey: 'active-headcount', groupBy: 'employee.department' });
    expect(byDept.breakdown).toEqual(
      expect.arrayContaining([{ label: 'Engineering', value: 3 }, { label: 'Sales', value: 1 }, { label: 'Marketing', value: 1 }]),
    );
    const noise = await tool(makeCtx(noiseOrgId), 'run_metric')({ metricKey: 'active-headcount' });
    expect(noise.value).toBe(1);
  });

  it('run_metric rejects unknown metrics and invalid configs', async () => {
    const run = tool(makeCtx(orgId), 'run_metric');
    await expect(run({ metricKey: 'nope' })).rejects.toThrow('Unknown metricKey');
    await expect(run({ metricConfig: { field: 'employee.fullName', aggregation: 'count' } })).rejects.toThrow('Unknown field');
  });

  it('describe_fields and list_metrics describe structure, not people', async () => {
    const fields = (await tool(makeCtx(orgId), 'describe_fields')({ model: 'offer' })) as unknown as Array<{ key: string }>;
    expect(fields.map((f) => f.key)).toContain('offer.extendedAt');
    // Salary is restricted (F3.6): the agent never sees it.
    expect(fields.map((f) => f.key)).not.toContain('offer.baseSalary');
    expect(fields.every((f) => f.key.startsWith('offer.'))).toBe(true);
    const metrics = (await tool(makeCtx(orgId), 'list_metrics')()) as unknown as {
      presetMetrics: Array<{ metricKey: string; formula?: string }>;
    };
    expect(JSON.stringify(metrics)).not.toContain('E One');
    // Every preset says how it is worked out, ratios included (F3.4).
    expect(metrics.presetMetrics.find((m) => m.metricKey === 'attrition-rate-12m')?.formula).toMatch(/divided by/);
    expect(metrics.presetMetrics.map((m) => m.metricKey)).not.toContain('avg-accepted-offer-salary');
    // Nor can it run a restricted field directly.
    await expect(
      tool(makeCtx(orgId), 'run_metric')({ metricConfig: { field: 'offer.baseSalary', aggregation: 'average' } }),
    ).rejects.toThrow(/restricted/);
  });

  it('adds, updates, reorders and removes widgets on the working layout', async () => {
    const ctx = makeCtx(orgId);
    const add = tool(ctx, 'add_widget');
    const kpi = await add({ widgetType: 'kpi-hires', config: { dateRange: '90d' } });
    const chart = await add({ widgetType: 'chart-pipeline-funnel', config: { dateRange: '90d' } });
    expect(chart.ignoredOptions).toEqual(['dateRange']);
    const card = await add({
      widgetType: 'custom-card',
      config: { title: 'Applications by source', metricConfig: { field: 'application.count', aggregation: 'count', groupBy: 'application.source' } },
    });
    expect(ctx.layout.widgets).toHaveLength(3);
    expect(ctx.layout.widgets[0]).toMatchObject({ widgetType: 'kpi-hires', x: 0, y: 0, config: { dateRange: '90d' } });

    await tool(ctx, 'update_widget')({ widgetId: kpi.widgetId, config: { dateRange: '30d' }, w: 4 });
    expect(ctx.layout.widgets[0]).toMatchObject({ w: 4, config: { dateRange: '30d' } });

    await tool(ctx, 'reorder_widgets')({ widgetIds: [card.widgetId as string] });
    expect(ctx.layout.widgets[0]!.id).toBe(card.widgetId);
    expect(ctx.layout.widgets[0]).toMatchObject({ x: 0, y: 0 });

    await tool(ctx, 'remove_widget')({ widgetId: chart.widgetId });
    expect(ctx.layout.widgets.map((w) => w.id)).not.toContain(chart.widgetId);
    await expect(tool(ctx, 'remove_widget')({ widgetId: 'missing' })).rejects.toThrow('No widget');
  });

  it('keeps a custom card’s opt-out from the dashboard filters through an edit', async () => {
    const ctx = makeCtx(orgId);
    const add = tool(ctx, 'add_widget');
    const card = await add({ widgetType: 'custom-card', config: { metricKey: 'recent-hires-30d', ignoreFilters: true } });
    await tool(ctx, 'update_widget')({ widgetId: card.widgetId, config: { title: 'New starters' } });
    expect(ctx.layout.widgets[0]!.config).toMatchObject({ title: 'New starters', ignoreFilters: true });
    await tool(ctx, 'update_widget')({ widgetId: card.widgetId, config: { ignoreFilters: false } });
    expect(ctx.layout.widgets[0]!.config.ignoreFilters).toBe(false);
    expect((await add({ widgetType: 'kpi-hires', config: { ignoreFilters: true } })).ignoredOptions).toEqual(['ignoreFilters']);
  });

  it('sets, keeps and removes a target, only where one can be shown', async () => {
    const ctx = makeCtx(orgId);
    const add = tool(ctx, 'add_widget');
    const update = tool(ctx, 'update_widget');
    const target = { value: 30, better: 'lower' };
    const kpi = await add({ widgetType: 'kpi-time-to-fill', config: { target } });
    await update({ widgetId: kpi.widgetId, config: { dateRange: '90d' } });
    expect(ctx.layout.widgets[0]!.config).toMatchObject({ dateRange: '90d', target });
    await update({ widgetId: kpi.widgetId, config: { target: null } });
    expect(ctx.layout.widgets[0]!.config.target).toBeUndefined();
    const chart = await add({ widgetType: 'chart-headcount-trend', config: { target } });
    expect(chart.ignoredOptions).toEqual(['target']);
    await expect(update({ widgetId: kpi.widgetId, config: { target: { value: 30 } } })).rejects.toThrow('Invalid arguments');
  });

  it('restyles a custom card without touching its metric or other settings', async () => {
    const ctx = makeCtx(orgId);
    const add = tool(ctx, 'add_widget');
    const update = tool(ctx, 'update_widget');
    const metricConfig = { field: 'application.count', aggregation: 'count', groupBy: 'application.source' };
    const card = await add({ widgetType: 'custom-card', config: { title: 'Sources', metricConfig, visual: { chart: 'column', limit: 4 } } });
    const before = ctx.layout.widgets[0]!.config;
    await update({ widgetId: card.widgetId, config: { visual: { color: 'blue' } } });
    expect(ctx.layout.widgets[0]!.config).toEqual({ ...before, visual: { chart: 'column', limit: 4, color: 'blue' } });
    await update({ widgetId: card.widgetId, config: { title: 'Where people apply' } });
    expect(ctx.layout.widgets[0]!.config.visual).toEqual({ chart: 'column', limit: 4, color: 'blue' });

    const line = await update({ widgetId: card.widgetId, config: { visual: { chart: 'line' } } });
    expect(line.ignoredOptions).toEqual([expect.stringContaining('Needs a breakdown by period')]);
    await expect(update({ widgetId: card.widgetId, config: { visual: { chart: 'pie' } } })).rejects.toThrow('Invalid arguments');
    expect((await add({ widgetType: 'kpi-hires', config: { visual: { color: 'blue' } } })).ignoredOptions).toEqual(['visual']);
  });

  it('keeps a second breakdown and says when the chosen chart hides it', async () => {
    const ctx = makeCtx(orgId);
    const metricConfig = { field: 'application.count', aggregation: 'count', groupBy: 'application.source', splitBy: 'application.status' };
    const stacked = await tool(ctx, 'add_widget')({ widgetType: 'custom-card', config: { title: 'Sources', metricConfig, visual: { chart: 'stacked' } } });
    expect(stacked.ignoredOptions ?? []).toEqual([]);
    expect(ctx.layout.widgets[0]!.config.metricConfig).toMatchObject({ splitBy: 'application.status' });
    const column = await tool(ctx, 'update_widget')({ widgetId: stacked.widgetId, config: { visual: { chart: 'column' } } });
    expect(column.ignoredOptions).toEqual([expect.stringContaining('shows only the first breakdown')]);
  });

  it('rejects unknown widget types and invalid custom metrics', async () => {
    const ctx = makeCtx(orgId);
    const add = tool(ctx, 'add_widget');
    await expect(add({ widgetType: 'chart-salary-by-person' })).rejects.toThrow('Unknown widget type');
    await expect(
      add({ widgetType: 'custom-card', config: { metricConfig: { field: 'employee.count', aggregation: 'count', groupBy: 'offer.status' } } }),
    ).rejects.toThrow('Metric is not valid');
    await expect(add({ widgetType: 'custom-card' })).rejects.toThrow('needs metricKey or metricConfig');
    await expect(add({ widgetType: 'kpi-hires', w: 40 })).rejects.toThrow('Invalid arguments');
    expect(ctx.layout.widgets).toHaveLength(0);
  });

  it('create_dashboard starts an empty layout', async () => {
    const ctx = makeCtx(orgId, { widgets: [{ id: 'x', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} }] });
    await tool(ctx, 'create_dashboard')({ name: 'Recruitment' });
    expect(ctx.newDashboardName).toBe('Recruitment');
    expect(ctx.layout.widgets).toEqual([]);
  });

  it('propose_metric validates with the query engine and only proposes', async () => {
    const ctx = makeCtx(orgId);
    const result = await tool(ctx, 'propose_metric')({
      name: 'Accepted offers',
      description: 'Offers candidates accepted',
      metricConfig: { field: 'offer.count', aggregation: 'count', filters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }] },
    });
    expect(result).toMatchObject({ proposed: true, currentValue: '2', fieldsUsed: ['offer.count', 'offer.status'] });
    expect(ctx.proposals).toHaveLength(1);
    await expect(
      tool(ctx, 'propose_metric')({ name: 'Bad', description: 'x', metricConfig: { field: 'offer.baseSalary', aggregation: 'count' } }),
    ).rejects.toThrow('not valid');
  });

  it('propose_metric lists the fields both parts of a ratio read', async () => {
    const result = await tool(makeCtx(orgId), 'propose_metric')({
      name: 'Applications per open role',
      description: 'Active applications for each open role',
      metricConfig: {
        field: 'application.count',
        aggregation: 'ratio',
        filters: [{ field: 'application.status', operator: 'equals', value: 'ACTIVE' }],
        denominator: { field: 'pipelineRole.count', filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'OPEN' }] },
      },
    });
    expect(result).toMatchObject({
      currentValue: '2',
      fieldsUsed: ['application.count', 'application.status', 'pipelineRole.count', 'pipelineRole.status'],
    });
  });

  it('schedule_report only accepts the organisation’s own users', async () => {
    const ctx = makeCtx(orgId, { widgets: [] }, ['hr@example.com']);
    await expect(tool(ctx, 'schedule_report')({ day: 'monday', recipients: ['outsider@example.com'] })).rejects.toThrow(
      'not Koora users',
    );
    await tool(ctx, 'schedule_report')({ day: 'monday', recipients: ['HR@example.com'] });
    expect(ctx.proposals[0]).toMatchObject({ kind: 'schedule_report', report: { dayOfWeek: 1, recipients: ['hr@example.com'] } });
  });

  it('find_values lists a field’s values with counts, in this organisation only', async () => {
    const find = tool(makeCtx(orgId), 'find_values');
    const { values } = (await find({ field: 'employee.department' })) as { values: Array<{ value: string; records: number }> };
    expect(values.map((v) => v.value)).toEqual(expect.arrayContaining(['Engineering', 'Sales', 'Marketing']));
    expect(values.reduce((sum, v) => sum + v.records, 0)).toBe(6);
    expect((await find({ field: 'employee.department', search: 'eng' })).values).toMatchObject([{ value: 'Engineering' }]);
    expect((await find({ field: 'employee.department', search: 'zzz' })).otherValues).toContain('Sales');
    const noise = (await tool(makeCtx(noiseOrgId), 'find_values')({ field: 'employee.department' })) as { values: Array<{ records: number }> };
    expect(noise.values.reduce((sum, v) => sum + v.records, 0)).toBeLessThan(6);
  });

  it('find_values refuses restricted fields, dates and numbers', async () => {
    const find = tool(makeCtx(orgId), 'find_values');
    await expect(find({ field: 'offer.baseSalary' })).rejects.toThrow(/restricted/);
    await expect(find({ field: 'employee.startDate' })).rejects.toThrow(/not a text or list field/);
    await expect(find({ field: 'employee.fullName' })).rejects.toThrow(/Unknown field|not a text/);
  });

  it('edits part of a card’s metric and reports what it now shows (D3.1)', async () => {
    const ctx = makeCtx(orgId);
    const metricConfig = { field: 'employee.count', aggregation: 'count', groupBy: 'employee.department' };
    const added = await tool(ctx, 'add_widget')({ widgetType: 'custom-card', config: { title: 'Staff', metricConfig } });
    expect(added.shows).toMatchObject({ groups: expect.any(Number) });
    const widgetId = added.widgetId as string;
    const active = { field: 'employee.status', operator: 'equals', value: 'ACTIVE' };
    const edited = await tool(ctx, 'update_widget')({ widgetId, config: { metricChanges: { addFilters: [active] } } });
    expect(edited.shows).toMatchObject({ value: '4', groups: 3 });
    expect(ctx.layout.widgets[0]!.config).toMatchObject({ title: 'Staff', metricConfig: { groupBy: 'employee.department', filters: [active] } });

    const changes = (filter: object) => tool(ctx, 'update_widget')({ widgetId, config: { metricChanges: { addFilters: [filter] } } });
    // A wrong value says so in words, not as a database error.
    await expect(changes({ ...active, value: 'active' })).rejects.toThrow(/Use one of: ACTIVE/);
    const none = await changes({ field: 'employee.department', operator: 'equals', value: 'engineering' });
    expect(JSON.stringify(none.shows)).toMatch(/No records match/);
    await expect(tool(ctx, 'update_widget')({ widgetId, config: { metricConfig, metricChanges: { groupBy: null } } })).rejects.toThrow('not both');
  });

  it('turns a saved preset into an editable metric, but not a built-in widget', async () => {
    const ctx = makeCtx(orgId);
    const card = await tool(ctx, 'add_widget')({ widgetType: 'custom-card', config: { metricKey: 'active-headcount' } });
    await tool(ctx, 'update_widget')({ widgetId: card.widgetId, config: { metricChanges: { groupBy: 'employee.department' } } });
    const { config } = ctx.layout.widgets.find((w) => w.id === card.widgetId)!;
    expect(config.metricConfig).toMatchObject({ groupBy: 'employee.department' });
    expect(config.metricKey).toBeUndefined();
    const kpi = await tool(ctx, 'add_widget')({ widgetType: 'kpi-hires' });
    await expect(
      tool(ctx, 'update_widget')({ widgetId: kpi.widgetId, config: { metricChanges: { groupBy: 'employee.department' } } }),
    ).rejects.toThrow(/fixed metric/);
  });
});
