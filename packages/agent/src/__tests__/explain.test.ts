import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { MetricResult } from '@koora/analytics';
import { seedAnalyticsOrg, seedNoiseOrg } from '../../../analytics/src/__tests__/fixtures';
import { auditLayout, explainChange, explainInputSchema, type AuditFacts } from '../explain';
import { buildTools, type AgentContext } from '../tools';
import type { WidgetInstance } from '../widgets';

const widget = (id: string, widgetType: string, config: WidgetInstance['config'] = {}): WidgetInstance => ({
  id,
  widgetType,
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  config,
});

const HIRES_30 = {
  field: 'employee.count',
  aggregation: 'count' as const,
  filters: [],
  rateFilters: [],
  dateField: 'employee.startDate',
  dateWindow: 'last_30' as const,
};

const ok = (value: number, breakdown?: MetricResult['breakdown']): MetricResult => ({ value, formattedValue: String(value), ...(breakdown ? { breakdown } : {}) });

const facts = (over: Partial<AuditFacts> = {}): AuditFacts => ({
  datasetRows: { employee: 10, pipelineRole: 3, application: 5, offer: 2 },
  customResults: {},
  ...over,
});

describe('auditLayout (no database needed)', () => {
  it('finds duplicates, treating "dashboard" dates as the default', () => {
    const issues = auditLayout(
      { widgets: [widget('a', 'kpi-hires'), widget('b', 'kpi-hires', { dateRange: 'dashboard' }), widget('c', 'kpi-hires', { dateRange: '30d' })] },
      facts(),
    );
    expect(issues).toEqual([
      expect.objectContaining({ kind: 'duplicate', widgetIds: ['a', 'b'], fixes: [{ tool: 'remove_widget', args: { widgetId: 'b' } }] }),
    ]);
  });

  it('suggests the built-in chart for a breakdown in a card, and only removal when the chart is already there', () => {
    const card = widget('card', 'custom-card', { metricKey: 'headcount-by-level' });
    const results = { card: ok(4, [{ label: 'L3', value: 2 }, { label: 'L1', value: 1 }]) };
    const [alone] = auditLayout({ widgets: [card] }, facts({ customResults: results }));
    expect(alone.kind).toBe('chart_type');
    expect(alone.fixes).toEqual([
      { tool: 'add_widget', args: { widgetType: 'chart-workforce-mix', config: { breakdownBy: 'level' } } },
      { tool: 'remove_widget', args: { widgetId: 'card' } },
    ]);
    const [withChart] = auditLayout({ widgets: [card, widget('mix', 'chart-workforce-mix', { breakdownBy: 'level' })] }, facts({ customResults: results }));
    expect(withChart.fixes).toEqual([{ tool: 'remove_widget', args: { widgetId: 'card' } }]);
  });

  it('adds a prior-period comparison to cards that cover a period', () => {
    const card = widget('r', 'custom-card', { title: 'Hires', metricConfig: HIRES_30 });
    const [issue] = auditLayout({ widgets: [card] }, facts({ customResults: { r: ok(2) } }));
    expect(issue.kind).toBe('missing_comparison');
    const args = issue.fixes[0].args as { config: { metricConfig: { comparison: unknown; dateWindow: string } } };
    expect(args.config.metricConfig.comparison).toEqual({ type: 'previous_period' });
    expect(args.config.metricConfig.dateWindow).toBe('last_30');
  });

  it('flags empty and broken widgets', () => {
    const issues = auditLayout(
      {
        widgets: [
          widget('oa', 'kpi-offer-acceptance'),
          widget('hc', 'kpi-headcount'),
          widget('zero', 'custom-card', { metricConfig: { field: 'offer.count', aggregation: 'count', filters: [], rateFilters: [] } }),
          widget('bad', 'custom-card', { metricConfig: { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [] } }),
        ],
      },
      facts({
        datasetRows: { employee: 10, pipelineRole: 0, application: 0, offer: 0 },
        customResults: { zero: ok(0), bad: { value: null, formattedValue: '—', error: 'Unknown field' } },
      }),
    );
    expect(issues.map((i) => [i.kind, i.widgetIds[0]])).toEqual([
      ['empty', 'oa'],
      ['empty', 'zero'],
      ['broken', 'bad'],
    ]);
  });

  it('finds nothing wrong with a sound dashboard', () => {
    expect(auditLayout({ widgets: [widget('a', 'kpi-headcount'), widget('b', 'chart-headcount-trend')] }, facts())).toEqual([]);
  });

  it('defaults the period to 90 days', () => {
    expect(explainInputSchema.parse({ metric: 'hires' }).periodDays).toBe(90);
  });
});

describe.skipIf(!hasTestDatabase)('explain_change and audit_dashboard against fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;
  const ctx = (organisationId: string): Pick<AgentContext, 'organisationId' | 'orgMetrics'> => ({ organisationId, orgMetrics: [] });

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('explains hires by department and location', async () => {
    // Started in the last 90 days: E Two (Eng, Nairobi), E Five (Eng, Nairobi), E Six (Marketing, Lagos). None in the 90 before.
    const e = await explainChange(ctx(orgId), { metric: 'hires', periodDays: 90 });
    expect([e.current, e.previous, e.change, e.changePercent]).toEqual([3, 0, 3, null]);
    expect(e.breakdowns[0].rows).toEqual([
      { label: 'Engineering', change: 2, values: { current: 2, previous: 0 } },
      { label: 'Marketing', change: 1, values: { current: 1, previous: 0 } },
    ]);
    expect(e.breakdowns[1].rows.map((r) => [r.label, r.change])).toEqual([['Nairobi', 2], ['Lagos', 1]]);
    expect(e.topContributors[0]).toEqual({ dimension: 'Department', label: 'Engineering', change: 2 });
    expect(e.months).toHaveLength(6);
    expect(e.months.reduce((sum, m) => sum + m.value, 0)).toBeGreaterThanOrEqual(3);
    expect(e.pinWidget).toMatchObject({ widgetType: 'custom-card', config: { metricConfig: { groupBy: 'employee.department', dateWindow: 'last_90' } } });
  });

  it('explains headcount as joiners minus leavers', async () => {
    // 30 days ago: E One, E Three, E Four, E Five. Today: E One, E Two, E Three, E Five, E Six.
    const e = await explainChange(ctx(orgId), { metric: 'headcount', periodDays: 30 });
    expect([e.previous, e.current, e.change]).toEqual([4, 5, 1]);
    const dept = Object.fromEntries(e.breakdowns[0].rows.map((r) => [r.label, r.values]));
    expect(dept).toEqual({ Engineering: { joined: 1, left: 0 }, Marketing: { joined: 1, left: 0 }, Sales: { joined: 0, left: 1 } });
    expect(e.pinWidget.widgetType).toBe('chart-hires-vs-attrition');
    expect(e.months.at(-1)?.value).toBe(5);
  });

  it('refuses a metric with no date field', async () => {
    await expect(explainChange(ctx(orgId), { metricKey: 'active-headcount', periodDays: 90 })).rejects.toThrow(/no date field/);
  });

  it('only counts the organisation’s own rows', async () => {
    const mine = await explainChange(ctx(orgId), { metric: 'hires', periodDays: 30 });
    const noise = await explainChange(ctx(noiseOrgId), { metric: 'hires', periodDays: 30 });
    expect(mine.current).toBe(2);
    expect(noise.current).toBe(1);
    expect(noise.breakdowns[0].rows).toEqual([{ label: 'Engineering', change: 1, values: { current: 1, previous: 0 } }]);
  });

  it('audit_dashboard runs as a tool on the working layout', async () => {
    let n = 0;
    const agentCtx: AgentContext = {
      organisationId: orgId,
      layout: { widgets: [widget('a', 'kpi-hires'), widget('b', 'kpi-hires'), widget('c', 'custom-card', { title: 'Hires', metricConfig: HIRES_30 }), widget('d', 'custom-card', { metricKey: 'recent-hires-30d' })] },
      proposals: [],
      orgMetrics: [],
      memberEmails: [],
      nextId: (p) => `${p}-${++n}`,
    };
    const audit = buildTools(agentCtx).find((t) => t.name === 'audit_dashboard')!;
    const result = (await audit.execute({})) as { issues: Array<{ kind: string }> };
    expect(result.issues.map((i) => i.kind)).toEqual(['duplicate', 'missing_comparison']);
  });
});
