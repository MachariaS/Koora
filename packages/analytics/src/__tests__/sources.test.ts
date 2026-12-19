import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { FULL_ACCESS, MetricSourceError, RESTRICTED_FIELD_ERROR, describeFilter, describeMetricConfig, describeMetricSource, metricConfigSchema } from '..';
import { daysAgo, seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

describe('describing a metric config (no database needed)', () => {
  it('turns a count with filters and a window into plain language', () => {
    const config = metricConfigSchema.parse({
      field: 'employee.count',
      aggregation: 'count',
      filters: [{ field: 'employee.department', operator: 'equals', value: 'Engineering' }],
      dateField: 'employee.startDate',
      dateWindow: 'last_30',
      groupBy: 'employee.level',
    });
    const d = describeMetricConfig(config);
    expect(d.formula).toBe('Number of employees matching the filters.');
    expect(d.filters).toEqual(['Department is Engineering']);
    expect(d.window).toMatch(/^Last 30 days: \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}$/);
    expect(d.details).toContainEqual({ label: 'Broken down by', value: 'Level' });
  });

  it('describes a rate by its numerator and denominator', () => {
    const config = metricConfigSchema.parse({
      field: 'offer.count',
      aggregation: 'rate',
      rateFilters: [{ field: 'offer.status', operator: 'equals', value: 'ACCEPTED' }],
    });
    expect(describeMetricConfig(config).formula).toBe('Offers where Offer status is Accepted, divided by all offers, × 100.');
  });

  it('describes averages and empty-value filters', () => {
    const config = metricConfigSchema.parse({ field: 'offer.baseSalary', aggregation: 'average' });
    expect(describeMetricConfig(config).formula).toBe('Average of offer base salary across offers.');
    expect(describeMetricConfig(config).notes).toContain('No filters: every row in the dataset counts.');
    expect(describeFilter({ field: 'employee.level', operator: 'is_null' })).toBe('Level is empty');
    expect(describeFilter({ field: 'employee.status', operator: 'in', value: ['ACTIVE', 'ON_LEAVE'] })).toBe('Employee status is one of Active, On leave');
  });

  it('describes a ratio by both parts, and says the bottom is not windowed', () => {
    const config = metricConfigSchema.parse({
      field: 'employee.count',
      aggregation: 'ratio',
      dateField: 'employee.endDate',
      dateWindow: 'last_365',
      denominator: { field: 'employee.count', filters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }] },
      percent: true,
    });
    const d = describeMetricConfig(config);
    expect(d.formula).toBe('Number of employees, divided by the number of employees where Employee status is Active, × 100.');
    expect(d.filters).toEqual(['Divisor: Employee status is Active']);
    expect(d.details).toContainEqual({ label: 'Divisor window', value: expect.stringMatching(/Not limited by date/) });
    expect(d.notes.join(' ')).toMatch(/divisor is zero/);
  });

  it('describes a distinct count', () => {
    const config = metricConfigSchema.parse({ field: 'employee.department', aggregation: 'distinct_count' });
    expect(describeMetricConfig(config).formula).toBe('Number of different department values across employees.');
  });

  it('refuses a config the query engine would refuse', async () => {
    await expect(describeMetricSource('org_none', { kind: 'custom', config: { field: 'employee.salary', aggregation: 'count' } }))
      .rejects.toThrow(MetricSourceError);
    await expect(describeMetricSource('org_none', { kind: 'custom', metricKey: 'nope' })).rejects.toThrow(/Unknown metricKey/);
  });
});

describe.skipIf(!hasTestDatabase)('describeMetricSource against fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;
  let csvId: string;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
    const csv = await prisma.dataSource.create({
      data: { organisationId: orgId, name: 'People export', kind: 'CSV', status: 'ACTIVE', lastSyncedAt: daysAgo(2) },
    });
    csvId = csv.id;
    // Two of the six fixture employees came from the CSV; the rest were added by hand.
    const two = await prisma.employee.findMany({ where: { organisationId: orgId }, take: 2, select: { id: true } });
    await prisma.employee.updateMany({ where: { id: { in: two.map((e) => e.id) } }, data: { dataSourceId: csvId } });
    // A source in another organisation, synced more recently, must never appear.
    const other = await prisma.dataSource.create({
      data: { organisationId: noiseOrgId, name: 'Noise HRIS', kind: 'BAMBOOHR', status: 'ACTIVE', lastSyncedAt: new Date() },
    });
    await prisma.employee.updateMany({ where: { organisationId: noiseOrgId }, data: { dataSourceId: other.id } });
  });

  afterAll(async () => {
    await deleteTestOrg(prisma, orgId);
    await deleteTestOrg(prisma, noiseOrgId);
  });

  it('describes a built-in KPI with its datasets, sources and last sync', async () => {
    const s = await describeMetricSource(orgId, { kind: 'builtin', metric: 'hires', from: daysAgo(30), to: new Date(), departments: ['Engineering'] });
    expect(s.title).toBe('Hires');
    expect(s.filters).toEqual(['Department is Engineering']);
    expect(s.datasets).toEqual([{ model: 'employee', label: 'Employees', rows: 6 }]);
    expect(s.sources).toHaveLength(1);
    expect(s.sources[0]).toMatchObject({ id: csvId, name: 'People export', kind: 'CSV', rows: 2 });
    expect(s.unlinkedRows).toBe(4);
    expect(s.lastSyncedAt).toBe(s.sources[0].lastSyncedAt);
  });

  it('applies the department filter to offers, and says headcount is always as of today', async () => {
    const s = await describeMetricSource(orgId, { kind: 'builtin', metric: 'offerAcceptance', departments: ['Sales', 'Marketing'] });
    expect(s.filters).toEqual(['Department is one of Sales, Marketing']);
    const headcount = await describeMetricSource(orgId, { kind: 'builtin', metric: 'headcount' });
    expect(headcount.notes.join(' ')).toMatch(/as of today/);
    expect(s.datasets).toEqual([{ model: 'offer', label: 'Offers', rows: 4 }]);
  });

  it('describes a custom preset and traces offers to the roles they came with', async () => {
    const request = { kind: 'custom' as const, metricKey: 'avg-accepted-offer-salary' };
    // Salary is restricted (F3.6): members are refused, Owners and Admins see it.
    await expect(describeMetricSource(orgId, request)).rejects.toThrow(RESTRICTED_FIELD_ERROR);
    const s = await describeMetricSource(orgId, request, FULL_ACCESS);
    expect(s.title).toBe('Avg Accepted Offer Salary');
    expect(s.filters).toEqual(['Offer status is Accepted']);
    expect(s.sources).toEqual([]);
    expect(s.unlinkedRows).toBe(4);
    expect(s.lastSyncedAt).toBeNull();
  });

  it('lists both datasets for a ratio across two', async () => {
    const s = await describeMetricSource(orgId, { kind: 'custom', metricKey: 'applications-per-open-role' });
    expect(s.datasets.map((d) => d.model).sort()).toEqual(['application', 'pipelineRole']);
  });

  it('never counts rows or sources from another organisation', async () => {
    const s = await describeMetricSource(noiseOrgId, { kind: 'builtin', metric: 'headcount' });
    expect(s.datasets[0].rows).toBe(1);
    expect(s.sources.map((x) => x.name)).toEqual(['Noise HRIS']);
    const mine = await describeMetricSource(orgId, { kind: 'builtin', metric: 'headcount' });
    expect(mine.sources.map((x) => x.name)).toEqual(['People export']);
  });
});
