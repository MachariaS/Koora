import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import { getMetricFields, metricConfigSchema } from '@koora/analytics';
import { auditLayout, gatherAuditFacts } from '../explain';
import { explainPoint, pointPrompt } from '../explainPoint';
import { buildTools } from '../tools';

const REVIEWS = 'ds_performance_reviews';

describe.skipIf(!hasTestDatabase)('what the AI is told about ratings (F5)', () => {
  let orgId: string;
  let department: string;
  const metric = (config: object) => metricConfigSchema.parse({ field: `${REVIEWS}.attr.rating`, aggregation: 'average', filters: [], rateFilters: [], ...config });
  const latest = { field: `${REVIEWS}.worked.latest`, operator: 'equals', value: 'Yes' };
  const tool = (name: string) =>
    buildTools({ organisationId: orgId, layout: { widgets: [] }, proposals: [], orgMetrics: [], memberEmails: [], nextId: (p) => p }).find((t) => t.name === name)!;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Agent People Org')).id;
    await seedPeopleSample(prisma, orgId);
    const link = await prisma.datasetLink.findFirstOrThrow({ where: { organisationId: orgId, fromField: { startsWith: REVIEWS } } });
    department = `${REVIEWS}.rel.${link.id}.employee.department`;
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('gives the number with what it covers and which groups are hidden', async () => {
    const result = (await tool('run_metric').execute({ metricConfig: metric({ filters: [latest], groupBy: department }) })) as { formattedValue: string; breakdown: Array<{ label: string }>; notes: string[] };
    expect(result.formattedValue).toBe('2.95');
    expect(result.breakdown.map((b) => b.label)).toEqual(['Sales', 'Customer Success', 'Engineering']);
    expect(result.notes.join(' ')).toMatch(/2026 H1.*Left out.*Finance, Marketing, Operations, People and Product/);
  });

  it('lists the values of a worked-out field, so the AI can filter by it', async () => {
    const fields = (await tool('describe_fields').execute({ model: REVIEWS })) as Array<{ key: string; values?: string[]; use?: string }>;
    expect(fields.find((f) => f.key === `${REVIEWS}.worked.latest`)).toMatchObject({ values: ['Yes', 'No'], use: expect.stringContaining('latest only') });
  });

  it('says a card is hidden, not that nothing matches, and never offers to remove it', async () => {
    const config = { title: 'Finance ratings', metricConfig: metric({ filters: [latest, { field: department, operator: 'equals', value: 'Finance' }] }) };
    const added = JSON.stringify(await tool('add_widget').execute({ widgetType: 'custom-card', config }));
    expect(added).toContain('only for 5 people or more');
    expect(added).not.toContain('No records match');
    const layout = { widgets: [{ id: 'w1', widgetType: 'custom-card', x: 0, y: 0, w: 4, h: 2, config }] };
    expect(auditLayout(layout, await gatherAuditFacts(orgId, layout))).toEqual([]);
  });

  it('explains a review period against the one before it, without small groups or ratings as groups', async () => {
    const answer = await explainPoint(orgId, metric({ groupBy: `${REVIEWS}.attr.cycle` }), '2026 H1', await getMetricFields(orgId));
    if (!answer.ok) throw new Error(answer.error);
    const { explanation } = answer;
    expect(explanation).toMatchObject({ current: 2.95, previous: 3.07, previousPeriod: '2025 H2', basis: 'own' });
    expect(explanation.notes).toContain('Groups of fewer than 5 people are not shown.');
    const byDepartment = explanation.fields.find((f) => f.field === department)!;
    expect(byDepartment.parts.find((p) => p.label === 'Engineering')).toMatchObject({ current: 2.64, previous: 3.09, effect: -0.45 });
    expect(byDepartment.parts.map((p) => p.label)).not.toContain('Finance');
    expect(pointPrompt('Average rating', explanation)).toContain('do not add up to the total');
  });
});
