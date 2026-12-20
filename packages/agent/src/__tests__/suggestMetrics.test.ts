import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedAnalyticsOrg, seedNoiseOrg } from '../../../analytics/src/__tests__/fixtures';
import { signature, suggestMetrics } from '../suggestMetrics';
import { buildTools, type AgentContext } from '../tools';
import type { LayoutConfig } from '../widgets';

const makeCtx = (organisationId: string, layout: LayoutConfig = { widgets: [] }): AgentContext => ({
  organisationId, layout, proposals: [], orgMetrics: [], memberEmails: [], nextId: (p) => `${p}-1`,
});
const run = (ctx: AgentContext, name: string, args: unknown = {}) => buildTools(ctx).find((t) => t.name === name)!.execute(args);

describe.skipIf(!hasTestDatabase)('what else should I track? (D3.4)', { timeout: 20_000 }, () => {
  let orgId: string;
  let noiseId: string;
  beforeAll(async () => {
    [orgId, noiseId] = [await seedAnalyticsOrg(), await seedNoiseOrg()];
    const dataset = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_visits', name: 'Clinic visits', timeColumn: 'month', grain: 'month' } });
    const def = (key: string, label: string, type: string, restricted = false) => ({ organisationId: orgId, entity: 'ds_visits', key, label, type, restricted });
    await prisma.fieldDefinition.createMany({ data: [def('month', 'Month', 'date'), def('clinic', 'Clinic', 'enum'), def('visits', 'Visits', 'number'), def('fees', 'Fees', 'number', true)] });
    await prisma.datasetRow.createMany({
      data: [['2026-01-01', 'Karen', 5], ['2026-02-01', 'Karen', 7], ['2026-02-01', 'Westlands', 9]].map(([month, clinic, visits]) => ({
        organisationId: orgId, datasetId: dataset.id, attributes: { month: `${month}T00:00:00.000Z`, clinic, visits, fees: 999 } as object,
      })),
    });
  });
  afterAll(async () => {
    for (const id of [orgId, noiseId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('suggests metrics from the organisation’s own fields, each with something to show', async () => {
    const { suggestions } = await suggestMetrics(makeCtx(orgId), 'ds_visits');
    const titles = suggestions.map((s) => s.title);
    expect(titles).toEqual(expect.arrayContaining(['Total visits by month', 'Total visits by clinic', 'Total visits']));
    expect(suggestions.find((s) => s.title === 'Total visits')!.shows.value).toBe('21');
    expect(new Set(suggestions.map((s) => signature(s.metricConfig))).size).toBe(suggestions.length);
    // Another organisation has no such dataset.
    await expect(suggestMetrics(makeCtx(noiseId), 'ds_visits')).rejects.toThrow(/Unknown dataset/);
  });

  it('leaves out what the dashboard shows already', async () => {
    const first = (await suggestMetrics(makeCtx(orgId), 'ds_visits')).suggestions.find((s) => s.title === 'Total visits by clinic')!;
    const layout = { widgets: [{ id: 'c1', widgetType: 'custom-card', x: 0, y: 0, w: 4, h: 3, config: { title: 'Mine', metricConfig: first.metricConfig } }] } as LayoutConfig;
    const again = await suggestMetrics(makeCtx(orgId, layout), 'ds_visits');
    expect(again.alreadyShown).toBe(1);
    expect(again.suggestions.map((s) => s.title)).not.toContain(first.title);
  });

  it('never names a person or a restricted field, and every suggestion can be added', async () => {
    const ctx = makeCtx(orgId);
    const result = (await run(ctx, 'suggest_metrics')) as Awaited<ReturnType<typeof suggestMetrics>>;
    expect(result.suggestions.length).toBeGreaterThan(3);
    expect(result.suggestions.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(result)).not.toMatch(/E One|E Two|Candidate|baseSalary|fees/i);
    for (const s of result.suggestions) await run(ctx, 'add_widget', { widgetType: 'custom-card', config: { title: s.title, metricConfig: s.metricConfig } });
    expect(ctx.layout.widgets).toHaveLength(result.suggestions.length);
  });

  it('counts gaps for the assistant, never saying whose', async () => {
    const result = (await run(makeCtx(orgId), 'check_data_quality')) as { emptyFields: { records: number; gaps: unknown[] } };
    expect(result.emptyFields.records).toBe(6);
    expect(result.emptyFields.gaps).toContainEqual({ field: 'employee.level', label: 'Level', missing: 1 });
    expect(JSON.stringify(result)).not.toMatch(/E (One|Two|Three|Four|Five|Six)/);
    await expect(run(makeCtx(noiseId), 'check_data_quality', { entity: 'ds_visits' })).rejects.toThrow(/no dataset/);
  });
});
