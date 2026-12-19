import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { createRedactor } from '@platform/ai';
import { seedAnalyticsOrg } from '../../../analytics/src/__tests__/fixtures';
import { runAgent } from '../agent';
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
    // The tools were offered to the model.
    expect(requests[0]!.tools?.length).toBeGreaterThanOrEqual(11);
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
