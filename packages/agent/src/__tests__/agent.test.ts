import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { createRedactor } from '@platform/ai';
import { seedAnalyticsOrg } from '../../../analytics/src/__tests__/fixtures';
import { runAgent, STOPPED_EARLY } from '../agent';
import type { ChangeItem } from '../layout';
import { scriptedClient } from './helpers';

describe.skipIf(!hasTestDatabase)('runAgent', () => {
  let orgId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
  });

  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('builds a recruitment dashboard as a reviewable set of added widgets', async () => {
    const { client, requests } = scriptedClient([
      { calls: [{ name: 'list_metrics', args: {} }] },
      {
        calls: [
          { name: 'create_dashboard', args: { name: 'Recruitment' } },
          { name: 'add_widget', args: { widgetType: 'kpi-hires', config: { dateRange: '90d' } } },
          { name: 'add_widget', args: { widgetType: 'kpi-time-to-fill' } },
          { name: 'add_widget', args: { widgetType: 'kpi-offer-acceptance', config: { dateRange: '90d' } } },
          { name: 'add_widget', args: { widgetType: 'chart-pipeline-funnel' } },
          {
            name: 'add_widget',
            args: {
              widgetType: 'custom-card',
              config: {
                title: 'Applications by source',
                metricConfig: { field: 'application.count', aggregation: 'count', groupBy: 'application.source' },
              },
            },
          },
          { name: 'add_widget', args: { widgetType: 'table-open-roles' } },
        ],
      },
      { content: 'I built a recruitment dashboard for the last 90 days.' },
    ]);

    const result = await runAgent({
      organisationId: orgId,
      prompt: 'Build a recruitment dashboard for the last 90 days',
      layout: { widgets: [{ id: 'old', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} }] },
      client,
      model: 'test',
      redactor: createRedactor(),
    });

    expect(result.newDashboardName).toBe('Recruitment');
    expect(result.items.filter((i) => i.kind === 'add').length).toBeGreaterThanOrEqual(5);
    expect(result.items.every((i) => i.kind === 'add')).toBe(true);
    expect(result.calls.every((c) => !c.error)).toBe(true);
    expect(result.message).toContain('recruitment dashboard');
    expect(result.stopReason).toBe('done');
    // Only the tools this request needs were offered to the model (K4).
    const offered = (requests[0]!.tools as Array<{ function: { name: string } }>).map((t) => t.function.name);
    expect(offered).toEqual(expect.arrayContaining(['list_metrics', 'create_dashboard', 'add_widget']));
    expect(offered).not.toContain('schedule_report');
  });

  describe('fitting a free AI plan (K4)', () => {
    const LEAVERS_CHART = 'Add a bar chart of leavers by department for the last 12 months';
    const leaversCard = {
      widgetType: 'custom-card',
      config: {
        title: 'Leavers by department (last 12 months)',
        metricConfig: { field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', dateField: 'employee.endDate', dateWindow: 'last_365' },
        ignoreFilters: true,
        visual: { chart: 'bar' },
      },
    };

    it('previews the leavers chart with a small request', async () => {
      const { client, requests } = scriptedClient([
        { calls: [{ name: 'describe_fields', args: { model: 'employee' } }] },
        { calls: [{ name: 'add_widget', args: leaversCard }] },
        { content: 'I added a bar chart of leavers by department for the last 12 months.' },
      ]);
      const result = await runAgent({ organisationId: orgId, prompt: LEAVERS_CHART, layout: { widgets: [] }, client, model: 'test', redactor: createRedactor() });

      expect(result.calls.every((c) => !c.error)).toBe(true);
      expect(result.items).toHaveLength(1);
      expect(result.layoutAfter.widgets[0]!.config).toMatchObject({ visual: { chart: 'bar' }, metricConfig: { groupBy: 'employee.department', dateWindow: 'last_365' } });
      const sent = requests[0]!;
      const fixed = JSON.stringify(sent.tools).length + String(sent.messages[0]!.content).length;
      expect(fixed).toBeLessThanOrEqual(12_000);
      expect((sent.tools as Array<{ function: { name: string } }>).map((t) => t.function.name).sort()).toEqual(['add_widget', 'describe_fields', 'find_values', 'get_dashboard', 'list_metrics']);
    });

    it('ends with what it has, and says so, when time runs out', async () => {
      const { client } = scriptedClient([{ calls: [{ name: 'add_widget', args: leaversCard }] }, { content: 'never reached' }]);
      const start = Date.now();
      let clock = start;
      const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
      const slowClient = {
        chat: {
          completions: {
            create: async (...args: Parameters<typeof client.chat.completions.create>) => {
              clock += 46_000;
              return client.chat.completions.create(...args);
            },
          },
        },
      } as unknown as typeof client;
      const result = await runAgent({ organisationId: orgId, prompt: LEAVERS_CHART, layout: { widgets: [] }, client: slowClient, model: 'test', redactor: createRedactor(), deadline: start + 50_000 });
      now.mockRestore();
      expect(result.stopReason).toBe('deadline');
      expect(result.message).toBe(STOPPED_EARLY);
      // The card made before time ran out is kept for review.
      expect(result.items).toHaveLength(1);
    });
  });

  it('redacts names in the prompt and restores them in tool arguments', async () => {
    const redactor = createRedactor({ names: ['E One'] });
    const { client, requests } = scriptedClient([
      { calls: [{ name: 'add_widget', args: { widgetType: 'kpi-headcount', config: { title: '[PERSON_1] view' } } }] },
      { content: 'Added a card for [PERSON_1].' },
    ]);
    const result = await runAgent({
      organisationId: orgId,
      prompt: 'Add a headcount card called E One view',
      layout: { widgets: [] },
      client,
      model: 'test',
      redactor,
    });

    expect(JSON.stringify(requests)).not.toContain('E One');
    expect(result.layoutAfter.widgets[0]!.config.title).toBe('E One view');
    expect(result.message).toBe('Added a card for E One.');
  });

  describe('carrying on from a preview (D3.1)', () => {
    const card = {
      id: 'c1', widgetType: 'custom-card', x: 0, y: 0, w: 6, h: 4,
      config: { title: 'Staff', metricConfig: { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], groupBy: 'employee.department' } },
    } as const;
    const pending = { items: [{ id: 'add:c1', kind: 'add', widget: card }] as unknown as ChangeItem[] };
    const run = (client: Parameters<typeof runAgent>[0]['client'], prompt: string, extra: Partial<Parameters<typeof runAgent>[0]> = {}) =>
      runAgent({ organisationId: orgId, prompt, layout: { widgets: [] }, client, model: 'test', redactor: createRedactor(), pending, ...extra });

    it('edits the waiting card and proposes the whole change against the live dashboard', async () => {
      const { client, requests } = scriptedClient([
        { calls: [{ name: 'update_widget', args: { widgetId: 'c1', config: { metricChanges: { groupBy: 'employee.startDate', dateLevel: 'month' } } } }] },
        { content: 'Now by month.' },
      ]);
      const result = await run(client, 'make it monthly', { focusWidgetId: 'c1' });
      expect(result.calls.filter((c) => c.error)).toEqual([]);
      expect(result.items).toMatchObject([
        { kind: 'add', widget: { id: 'c1', config: { title: 'Staff', metricConfig: { groupBy: 'employee.startDate', dateLevel: 'month' } } } },
      ]);
      const system = String(requests[0]!.messages[0]!.content);
      expect(system).toContain('discard_pending_changes');
      expect(system).toContain('"Staff" (id c1)');
    });

    it('starts over when asked', async () => {
      const { client } = scriptedClient([
        { calls: [{ name: 'discard_pending_changes', args: {} }, { name: 'add_widget', args: { widgetType: 'kpi-headcount' } }] },
        { content: 'Started over.' },
      ]);
      const result = await run(client, 'forget that, just show headcount');
      expect(result.items).toMatchObject([{ kind: 'add', widget: { widgetType: 'kpi-headcount' } }]);
    });

    it('keeps building a dashboard that does not exist yet', async () => {
      const { client } = scriptedClient([{ calls: [{ name: 'add_widget', args: { widgetType: 'kpi-hires' } }] }, { content: 'Added.' }]);
      const result = await run(client, 'add hires', { pending: { ...pending, newDashboardName: 'Board pack' } });
      expect(result.newDashboardName).toBe('Board pack');
      expect(result.items.map((i) => i.kind)).toEqual(['add', 'add']);
    });

    it('offers no discard tool when nothing is waiting', async () => {
      const { client, requests } = scriptedClient([{ content: 'Hello.' }]);
      await run(client, 'hi', { pending: undefined });
      expect(JSON.stringify(requests)).not.toContain('discard_pending_changes');
    });
  });
});
