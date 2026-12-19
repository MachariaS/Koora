import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  CUSTOM_CARD_PRESETS,
  FULL_ACCESS,
  MEMBER_ACCESS,
  METRIC_FIELDS,
  addDimensionAlias,
  builtinFilterScope,
  describeMetricSource,
  executeMetric,
  fieldFiltersSchema,
  filterFieldOptions,
  filterKeyFor,
  fitFieldFilters,
  getAttritionRate,
  getHeadcount,
  getHeadcountByDepartment,
  getOfferAcceptanceRate,
  getPipelineFunnel,
  linkDimensionField,
  listFilterValues,
  validateMetricConfig,
  type CoreModel,
  type FieldFilter,
  type MetricConfig,
} from '..';
import { daysAgo, seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

const base = { filters: [], rateFilters: [] };
const people: MetricConfig = { ...base, field: 'employee.count', aggregation: 'count' };
const location = (...values: string[]): FieldFilter => ({ field: 'employee.location', values });

describe('which fields can filter a dashboard', () => {
  it('offers text and choice fields, not department, dates, numbers or names', () => {
    const keys = filterFieldOptions(METRIC_FIELDS).map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['employee.location', 'employee.level', 'employee.employmentType', 'application.source', 'offer.status']));
    for (const no of ['employee.department', 'employee.startDate', 'offer.baseSalary', 'employee.count', 'employee.headcount']) expect(keys).not.toContain(no);
  });

  it('uses one filter for every field that carries the same shared dimension', () => {
    expect(filterKeyFor('employee.department', METRIC_FIELDS)).toBe('department');
    expect(filterKeyFor('pipelineRole.department', METRIC_FIELDS)).toBe('department');
    const site = { ...METRIC_FIELDS['employee.location']!, model: 'ds_x' as const };
    expect(filterKeyFor('ds_x.attr.site', { ...METRIC_FIELDS, 'ds_x.attr.site': site })).toBe('employee.location');
    expect(filterKeyFor('ds_x.attr.boss', { 'ds_x.attr.boss': { ...site, dimension: 'manager' } })).toBeNull();
  });

  it('hides restricted fields from members and refuses a filter on one', () => {
    const fields = { ...METRIC_FIELDS, 'employee.attr.band': { ...METRIC_FIELDS['employee.level']!, label: 'Pay band', column: null, attribute: 'band', restricted: true } };
    expect(filterFieldOptions(fields, MEMBER_ACCESS).map((f) => f.key)).not.toContain('employee.attr.band');
    expect(filterFieldOptions(fields, FULL_ACCESS).map((f) => f.key)).toContain('employee.attr.band');
    const fit = fitFieldFilters(['employee'], [{ field: 'employee.attr.band', values: ['A'] }], fields, MEMBER_ACCESS);
    expect(fit.filters).toEqual([]);
    expect(JSON.stringify(fit.notes)).not.toContain('Pay band');
  });

  it('reports a filter the card’s records do not carry, and applies it to neither side of a ratio', () => {
    const fit = fitFieldFilters(['employee', 'pipelineRole'], [location('Nairobi')], METRIC_FIELDS);
    expect(fit.filters).toEqual([]);
    expect(fit.notes.map((n) => n.badge)).toEqual(['Location not applied']);
  });

  it('limits the number of filters and values', () => {
    expect(fieldFiltersSchema.safeParse(Array.from({ length: 11 }, () => location('a'))).success).toBe(false);
    expect(fieldFiltersSchema.safeParse([{ field: 'employee.level', values: [] }]).success).toBe(false);
  });
});

describe('headcount as a measure', () => {
  it('takes no date field, alone or as a divisor', () => {
    expect(validateMetricConfig({ ...base, field: 'employee.headcount', aggregation: 'count', dateField: 'employee.startDate', dateWindow: 'last_30' }).ok).toBe(false);
    expect(
      validateMetricConfig({ ...base, field: 'employee.count', aggregation: 'ratio', denominator: { field: 'employee.headcount', aggregation: 'count', filters: [], dateField: 'employee.startDate' } }).ok,
    ).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('field filters on fixture data', () => {
  let orgId: string;
  let noiseOrgId: string;
  const run = (config: MetricConfig, filters: FieldFilter[], access = MEMBER_ACCESS, departments?: string[]) =>
    executeMetric(orgId, config, undefined, access, { filters, departments });
  const scoped = async (model: CoreModel, filters: FieldFilter[], departments?: string[]) =>
    (await builtinFilterScope(orgId, model, { filters, departments })).scope;

  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    noiseOrgId = await seedNoiseOrg();
    const define = (entity: string, key: string, label: string, type: string, restricted = false) =>
      prisma.fieldDefinition.create({ data: { organisationId: orgId, entity, key, label, type, ...(restricted ? { restricted } : {}) } });
    await define('employee', 'team_code', 'Team code', 'string');
    await define('employee', 'band', 'Pay band', 'string', true);
    await prisma.employee.updateMany({ where: { organisationId: orgId, fullName: { in: ['E One', 'E Three'] } }, data: { attributes: { team_code: 7, band: 'A' } } });
    await prisma.employee.updateMany({ where: { organisationId: orgId, fullName: 'E Two' }, data: { attributes: { team_code: 'North', band: 'B' } } });
    const d = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_visits', name: 'Visits', grain: 'month' } });
    await define('ds_visits', 'site', 'Site', 'string');
    await define('ds_visits', 'visits', 'Visits', 'number');
    await prisma.datasetRow.createMany({
      data: [
        { site: 'Nairobi', visits: 10 },
        { site: 'NBO', visits: 5 },
        { site: 'Lagos', visits: 7 },
      ].map((attributes) => ({ organisationId: orgId, datasetId: d.id, attributes })),
    });
    await linkDimensionField(orgId, 'location', 'ds_visits.attr.site');
    await addDimensionAlias(orgId, 'location', 'NBO', 'Nairobi');
  });

  afterAll(async () => {
    for (const id of [orgId, noiseOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('keeps only this organisation’s matching records', async () => {
    expect((await run(people, [location('Nairobi')])).value).toBe(3);
    expect((await run(people, [location('Nairobi', 'Lagos')])).value).toBe(4);
    expect((await run(people, [location('Nairobi'), { field: 'employee.employmentType', values: ['FULL_TIME'] }])).value).toBe(2);
    expect((await run(people, [location('Nairobi')], MEMBER_ACCESS, ['Sales'])).value).toBe(0);
    expect((await run(people, [{ field: 'employee.status', values: ['NOPE'] }])).value).toBe(0);
  });

  it('holds together with the card’s own filter on the same field', async () => {
    const remote: MetricConfig = { ...people, filters: [{ field: 'employee.location', operator: 'equals', value: 'Remote' }] };
    expect((await run(remote, [location('Nairobi')])).value).toBe(0);
  });

  it('filters on custom fields, stored as text or as numbers', async () => {
    const code = (...values: string[]) => [{ field: 'employee.attr.team_code', values }];
    expect((await run(people, code('7'))).value).toBe(2);
    expect((await run(people, code('North', '7'))).value).toBe(3);
    expect(await getHeadcount(orgId, new Date(), await scoped('employee', code('7')))).toBe(2);
  });

  it('keeps restricted values from members', async () => {
    const band = [{ field: 'employee.attr.band', values: ['A'] }];
    expect(await run(people, band)).toMatchObject({ value: 6, filterNotes: [{ badge: 'Filter not applied' }] });
    expect((await run(people, band, FULL_ACCESS)).value).toBe(2);
    expect(await listFilterValues(orgId, 'employee.attr.band', MEMBER_ACCESS)).toBeNull();
    expect((await listFilterValues(orgId, 'employee.attr.band', FULL_ACCESS))?.values).toEqual(['A', 'B']);
  });

  it('follows applications and offers back to their role, and offers to their application', async () => {
    const filled = [{ field: 'pipelineRole.status', values: ['FILLED'] }];
    expect((await run({ ...people, field: 'application.count' }, filled)).value).toBe(3);
    expect((await run({ ...people, field: 'offer.count' }, filled)).value).toBe(3);
    expect((await run({ ...people, field: 'offer.count' }, [{ field: 'application.source', values: ['Referral'] }])).value).toBe(2);
    const funnel = await getPipelineFunnel(orgId, await scoped('application', filled));
    expect(funnel.reduce((n, p) => n + p.count, 0)).toBe(3);
    expect(await getOfferAcceptanceRate(orgId, daysAgo(90), new Date(), await scoped('offer', filled))).toBe(66.67);
  });

  it('reaches a dataset through a linked location, in any spelling', async () => {
    const visits: MetricConfig = { ...base, field: 'ds_visits.attr.visits', aggregation: 'sum' };
    expect((await run(visits, [location('Nairobi')])).value).toBe(15);
    expect((await run(visits, [location('NBO')])).value).toBe(15);
    expect((await run(people, [location('NBO')])).value).toBe(3);
    expect((await run(visits, [{ field: 'employee.level', values: ['L3'] }])).filterNotes?.map((n) => n.badge)).toEqual(['Level not applied']);
  });

  it('filters by a dataset’s own field', async () => {
    const site = [{ field: 'ds_visits.attr.site', values: ['Lagos'] }];
    // The linked field goes by the location filter instead.
    expect((await run({ ...base, field: 'ds_visits.attr.visits', aggregation: 'sum' }, site)).filterNotes).toHaveLength(1);
  });

  it('says what clicking a breakdown filters by', async () => {
    const by = (c: Partial<MetricConfig>) => executeMetric(orgId, { ...people, ...c });
    expect(await by({ groupBy: 'employee.department' })).toMatchObject({ filterKey: 'department', additive: true });
    expect(await by({ groupBy: 'employee.level' })).toMatchObject({ filterKey: 'employee.level', additive: true });
    expect(await by({ dimension: 'location' })).toMatchObject({ filterKey: 'employee.location' });
    const rate = await by({ aggregation: 'rate', rateFilters: [{ field: 'employee.status', operator: 'equals', value: 'ACTIVE' }], groupBy: 'employee.level' });
    expect(rate.additive).toBeUndefined();
  });

  it('gives every clicked bar the total it showed', async () => {
    for (const groupBy of ['employee.location', 'employee.level', 'employee.employmentType', 'employee.attr.team_code']) {
      const all = await executeMetric(orgId, { ...people, groupBy });
      for (const bar of all.breakdown!) expect((await run(people, [{ field: all.filterKey!, values: [bar.label] }])).value).toBe(bar.value);
    }
  });

  it('lists the values to choose from, for this organisation only', async () => {
    expect(await listFilterValues(orgId, 'employee.location')).toEqual({ values: ['Lagos', 'Nairobi', 'Remote'], more: false });
    expect((await listFilterValues(orgId, 'employee.location', MEMBER_ACCESS, 'nai'))?.values).toEqual(['Nairobi']);
    expect((await listFilterValues(noiseOrgId, 'employee.location'))?.values).toEqual(['Nairobi']);
    expect((await listFilterValues(orgId, 'employee.attr.team_code'))?.values).toEqual(['7', 'North']);
    expect(await listFilterValues(noiseOrgId, 'employee.attr.team_code')).toBeNull();
    for (const key of ['employee.department', 'offer.baseSalary', 'nope']) expect(await listFilterValues(orgId, key)).toBeNull();
  });

  it('names the filters in the source panel', async () => {
    const source = await describeMetricSource(orgId, { kind: 'builtin', metric: 'headcount', filters: [location('Nairobi', 'Lagos')] });
    expect(source.filters).toContain('Location is one of Nairobi, Lagos');
    const roles = await describeMetricSource(orgId, { kind: 'builtin', metric: 'timeToFill', filters: [location('Nairobi')] });
    expect(roles.filters.join()).not.toContain('Nairobi');
    expect(roles.notes.join()).toContain('Location filter does not apply');
  });

  describe('ready-made cards match the built-in ones', () => {
    it.each([[undefined], [['Engineering']], [['Sales', 'Marketing']]])('for departments %j', async (departments) => {
      const preset = (key: string, extra = {}) => executeMetric(orgId, { ...CUSTOM_CARD_PRESETS[key]!.config, ...extra }, undefined, MEMBER_ACCESS, { departments });
      expect((await preset('active-headcount')).value).toBe(await getHeadcount(orgId, new Date(), departments));
      expect((await preset('attrition-rate-12m')).value).toBe(await getAttritionRate(orgId, daysAgo(365), new Date(), departments));
      const byDept = await preset('active-headcount', { groupBy: 'employee.department' });
      expect(Object.fromEntries(byDept.breakdown!.map((b) => [b.label, b.value]))).toEqual(
        Object.fromEntries((await getHeadcountByDepartment(orgId, departments)).map((d) => [d.department, d.count])),
      );
    });

    it('breaks attrition down by average headcount too', async () => {
      const r = await executeMetric(orgId, { ...CUSTOM_CARD_PRESETS['attrition-rate-12m']!.config, groupBy: 'employee.department' });
      // Sales: 1 leaver over an average of 0 people then and 1 now.
      expect(r.breakdown).toContainEqual({ label: 'Sales', value: 200 });
    });
  });
});
