import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import {
  FULL_ACCESS,
  MEMBER_ACCESS,
  PAY_SPREAD_ERROR,
  RATING_SCATTER_ERROR,
  RESTRICTED_FIELD_ERROR,
  describeMetricConfig,
  executeMetric,
  fieldsFromDefinitions,
  filterKeyFor,
  getMetricFields,
  purposeHints,
  recordFields,
  validateMetricConfig,
  type MetricConfig,
  type MetricResult,
} from '..';

const asMap = (items?: Array<{ label: string; value: number }>) => Object.fromEntries((items ?? []).map((b) => [b.label, b.value]));
const badges = (r: MetricResult) => (r.filterNotes ?? []).map((n) => n.badge);

const REVIEWS = 'ds_performance_reviews';
const PAY = 'ds_compensation';
const LEAVE = 'ds_time_off';

describe('which fields say how one person is rated or paid (F5)', () => {
  const def = (entity: string, key: string, label: string, type = 'string', restricted = false) => ({ entity, key, label, type, allowedValues: [], restricted });
  const dataset = (key: string, name: string, purpose?: string, roles?: object) => ({ key, name, timeColumn: null, grain: null, purpose: purpose ?? null, roles: roles ?? null });
  const payDefs = [
    def('ds_pay', 'staff', 'Staff ID'),
    def('ds_pay', 'salary', 'Salary', 'number', true),
    def('ds_pay', 'currency', 'Currency'),
    def('ds_pay', 'from', 'Effective date', 'date'),
    def('ds_pay', 'dept', 'Dept'),
  ];
  const link = { id: 'l1', fromField: 'ds_pay.attr.staff', toField: 'employee.externalId' };
  const build = (ds = dataset('ds_pay', 'Salaries'), calculated: never[] = [], links = [link]) => fieldsFromDefinitions(payDefs, [ds], [], calculated, links);

  it('protects a pay dataset before anyone confirms it, and leaves it alone once someone says it is not one', () => {
    const fields = build();
    expect(fields['ds_pay.attr.salary']).toMatchObject({ personal: 'pay', unit: ['ds_pay.attr.currency'] });
    expect(fields['ds_pay.worked.latest']).toMatchObject({ label: 'Current pay', enumValues: ['Yes', 'No'] });
    expect(fields['ds_pay.worked.change']).toMatchObject({ personal: 'pay', restricted: true, format: 'percent' });

    const other = build(dataset('ds_pay', 'Salaries', 'other'));
    expect(other['ds_pay.attr.salary']!.personal).toBeUndefined();
    expect(Object.keys(other).some((k) => k.includes('.worked.'))).toBe(false);
  });

  it('takes each person’s department from the employee list, unless the dataset has its own', () => {
    expect(build()['ds_pay.rel.l1.employee.department']!.dimension).toBe('department');
    expect(filterKeyFor('ds_pay.rel.l1.employee.department', build())).toBe('department');
    const own = fieldsFromDefinitions(payDefs, [dataset('ds_pay', 'Salaries')], [{ dimension: 'department', fieldKey: 'ds_pay.attr.dept' }], [], [link]);
    expect(own['ds_pay.attr.dept']!.dimension).toBe('department');
    expect(own['ds_pay.rel.l1.employee.department']!.dimension).toBeUndefined();
  });

  it('carries the marks into a formula, and drops the currency from one that converts it', () => {
    const calculated = [
      { entity: 'ds_pay', key: 'yearly', label: 'Yearly', formula: '[ds_pay.attr.salary] * 12' },
      { entity: 'ds_pay', key: 'usd', label: 'In dollars', formula: 'if([ds_pay.attr.currency] = "KES", [ds_pay.attr.salary] / 130, [ds_pay.attr.salary])' },
    ];
    const fields = build(undefined, calculated as never[]);
    expect(fields['ds_pay.calc.yearly']).toMatchObject({ personal: 'pay', restricted: true, unit: ['ds_pay.attr.currency'] });
    expect(fields['ds_pay.calc.usd']).toMatchObject({ personal: 'pay', restricted: true });
    expect(fields['ds_pay.calc.usd']!.unit).toBeUndefined();
  });

  it('never filters a whole dashboard by a rating, or lists a worked-out field on one record', () => {
    const defs = [def('ds_reviews', 'staff', 'Employee ID'), def('ds_reviews', 'rating', 'Rating', 'number'), def('ds_reviews', 'label', 'Rating label'), def('ds_reviews', 'cycle', 'Cycle')];
    const fields = fieldsFromDefinitions(defs, [dataset('ds_reviews', 'Performance reviews')], [], [], []);
    expect(fields['ds_reviews.attr.label']).toMatchObject({ personal: 'rating', groupable: true });
    expect(filterKeyFor('ds_reviews.attr.label', fields)).toBeNull();
    expect(filterKeyFor('ds_reviews.attr.cycle', fields)).toBe('ds_reviews.attr.cycle');
    expect(fields['ds_reviews.worked.latest']).toBeDefined();
    expect(Object.keys(recordFields('ds_reviews', fields)).some((k) => k.includes('.worked.'))).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('performance, pay and leave on the sample workbook (F5)', () => {
  let orgId: string;
  let employee: (dataset: string, field: string) => string;
  const run = (config: Partial<MetricConfig>, { access = MEMBER_ACCESS, dashboard, spread }: { access?: typeof MEMBER_ACCESS; dashboard?: object; spread?: 'box' | 'histogram' | 'scatter' } = {}) =>
    executeMetric(orgId, { filters: [], ...config } as MetricConfig, undefined, access, dashboard as never, spread);

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'People Sample Org')).id;
    await seedPeopleSample(prisma, orgId);
    const links = await prisma.datasetLink.findMany({ where: { organisationId: orgId } });
    employee = (dataset, field) => `${dataset}.rel.${links.find((l) => l.fromField.startsWith(`${dataset}.`))!.id}.employee.${field}`;
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  const is = (field: string, value: string | number, operator: 'equals' | 'less_than' = 'equals') => ({ field, operator, value });
  const latest = is(`${REVIEWS}.worked.latest`, 'Yes');
  const current = is(`${PAY}.worked.latest`, 'Yes');
  const inKes = is(`${PAY}.attr.currency`, 'KES');
  const approved = is(`${LEAVE}.attr.status`, 'Approved');
  const rating = { field: `${REVIEWS}.attr.rating`, aggregation: 'average' } as const;
  const pay = { field: `${PAY}.attr.amount`, aggregation: 'average' } as const;
  const days = { field: `${LEAVE}.attr.days`, aggregation: 'sum' } as const;
  const low = [is(`${REVIEWS}.attr.rating`, 3, 'less_than')];

  describe('performance', () => {
    it('shows 2.95 from 41 reviews for 2026 H1, and 39% rated 1 or 2', async () => {
      const average = await run({ ...rating, filters: [latest] });
      expect(average.value).toBeCloseTo(2.9512, 4);
      expect(average.formattedValue).toBe('2.95');
      expect(average.filterNotes).toEqual([{ badge: '2026 H1 · 41 reviews', detail: expect.stringContaining('41 reviews of 41 people'), info: true }]);
      const share = await run({ field: `${REVIEWS}.count`, aggregation: 'rate', filters: [latest], rateFilters: low });
      expect([share.value, badges(share)]).toEqual([39.02, ['2026 H1 · 41 reviews']]);
    });

    it('shows Engineering at 2.64, and hides the departments with too few people', async () => {
      const byDepartment = await run({ ...rating, filters: [latest], dimension: 'department' });
      expect(asMap(byDepartment.breakdown)).toEqual({ Engineering: 2.64, Sales: 3, 'Customer Success': 3 });
      expect(byDepartment.hiddenGroups).toEqual(['Finance', 'Marketing', 'Operations', 'People', 'Product']);
      expect(badges(byDepartment)).toEqual(['2026 H1 · 41 reviews', '5 groups hidden']);
    });

    it('runs the review periods oldest first', async () => {
      const byPeriod = await run({ ...rating, groupBy: `${REVIEWS}.attr.cycle` });
      expect(byPeriod.breakdown).toEqual([
        { label: '2024 H1', value: 2.91 },
        { label: '2024 H2', value: 3.17 },
        { label: '2025 H1', value: 3.13 },
        { label: '2025 H2', value: 3.07 },
        { label: '2026 H1', value: 2.95 },
      ]);
      expect(byPeriod).toMatchObject({ breakdownKind: 'time', filterNotes: [{ badge: '191 reviews' }] });
      expect(byPeriod.periods).toBeUndefined();
      const shares = await run({ field: `${REVIEWS}.count`, aggregation: 'rate', rateFilters: low, groupBy: `${REVIEWS}.attr.cycle` });
      expect(shares.breakdown!.map((b) => b.value)).toEqual([29.41, 25, 26.32, 33.33, 39.02]);
    });

    it('counts people, not reviews: three people with fifteen reviews stay hidden', async () => {
      const all = await run({ ...rating, dimension: 'department' });
      expect(asMap(all.breakdown)).toEqual({ Sales: 3.32, Engineering: 3, Product: 3, Operations: 2.88, 'Customer Success': 2.81 });
      expect(all.hiddenGroups).toEqual(['Finance', 'Marketing', 'People']);
    });

    it('hides a small group however it is asked for', async () => {
      const finance = is(employee(REVIEWS, 'department'), 'Finance');
      const answers = [
        await run({ ...rating, filters: [latest, finance] }),
        await run({ ...rating, filters: [latest] }, { dashboard: { departments: ['Finance'] } }),
        // Asked by rating: how many people it names is counted before the rating is looked at.
        await run({ field: `${REVIEWS}.count`, aggregation: 'count', filters: [latest, finance, ...low] }),
        await run({ field: `${REVIEWS}.count`, aggregation: 'rate', filters: [latest, finance], rateFilters: low }),
        await run({ ...rating, aggregation: 'ratio', measure: 'sum', filters: [latest, finance], denominator: { field: `${REVIEWS}.count`, aggregation: 'count', filters: [latest, finance] } }),
      ];
      for (const answer of answers) expect([answer.value, answer.formattedValue, badges(answer)[0]]).toEqual([null, '—', 'Hidden: under 5 people']);
      expect(answers[0]!.filterNotes![0]!.detail).toBe("Koora shows ratings only for 5 people or more, because a smaller figure could show one person's.");
      expect((await run({ ...rating, filters: [latest, finance] }, { spread: 'histogram' })).spread).toMatchObject({ kind: 'histogram', tooFew: true });
    });

    it('hides the small pairs of a two-way table, and says so', async () => {
      const table = await run({ ...rating, groupBy: employee(REVIEWS, 'department'), splitBy: `${REVIEWS}.attr.cycle` });
      const cells = asMap(table.split!.cells.map((c) => ({ label: `${c.row}, ${c.column}`, value: c.value })));
      expect(cells['Engineering, 2026 H1']).toBe(2.64);
      expect(cells['Operations, 2026 H1']).toBeUndefined();
      expect(Object.keys(cells).some((k) => k.startsWith('Finance'))).toBe(false);
      expect(table.split).toMatchObject({ kind: 'time', hidden: true });
      expect(table.split!.columns.map((c) => c.label)).toEqual(['2024 H1', '2024 H2', '2025 H1', '2025 H2', '2026 H1']);
      expect(badges(table)).toContain('3 groups hidden');
      const twoWayRatio = { ...rating, aggregation: 'ratio', measure: 'sum', filters: [], rateFilters: [], groupBy: `${REVIEWS}.attr.cycle`, splitBy: employee(REVIEWS, 'department'), denominator: { field: `${REVIEWS}.count`, aggregation: 'count', filters: [] } };
      expect(validateMetricConfig(twoWayRatio as MetricConfig, await getMetricFields(orgId))).toMatchObject({ ok: false, error: expect.stringContaining('only one breakdown') });
    });

    it('spreads the ratings without showing who is alone at either end', async () => {
      const { spread } = await run({ ...rating, filters: [latest] }, { spread: 'histogram' });
      expect(spread).toMatchObject({ kind: 'histogram', count: 41, bins: [{ count: 16, open: 'below' }, { count: 11 }, { count: 14, open: 'above' }] });
      const boxes = (await run({ ...rating, filters: [latest], dimension: 'department' }, { spread: 'box' })).spread;
      expect(boxes).toMatchObject({ kind: 'box', hiddenGroups: 5, boxes: [{ label: 'Sales' }, { label: 'Customer Success' }, { label: 'Engineering' }] });
    });

    it('keeps the chart with a dot for each person’s rating to Owners and Admins', async () => {
      const config = { ...rating, compareWith: `${REVIEWS}.calc.double`, filters: [latest] };
      await prisma.calculatedField.create({ data: { organisationId: orgId, entity: REVIEWS, key: 'double', label: 'Twice', formula: `[${REVIEWS}.attr.rating] * 2` } });
      expect(await run(config, { spread: 'scatter' })).toMatchObject({ value: null, error: RATING_SCATTER_ERROR });
      expect((await run(config, { spread: 'scatter', access: FULL_ACCESS })).spread).toMatchObject({ kind: 'scatter', count: 41 });
      expect((await run(config)).canSpread).toEqual(['histogram', 'box']);
    });

    it('keeps to the latest period whatever the dashboard’s dates, and follows its department', async () => {
      const dashboard = { from: new Date('2024-01-01'), to: new Date('2024-12-31') };
      expect(badges(await run({ ...rating, filters: [latest] }, { dashboard }))).toEqual(['2026 H1 · 41 reviews']);
      expect(badges(await run(rating, { dashboard }))).toEqual(['191 reviews', 'Dates not applied']);
      const engineering = await run({ ...rating, filters: [latest] }, { dashboard: { ...dashboard, departments: ['Engineering'] } });
      expect([engineering.formattedValue, badges(engineering)]).toEqual(['2.64', ['2026 H1 · 11 reviews']]);
    });
  });

  describe('pay', () => {
    it('never averages different currencies, and says what to do instead', async () => {
      const mixed = await run({ ...pay, filters: [current] });
      expect(mixed.value).toBeNull();
      expect(mixed.error).toBe('This would mix pay in GBP, GHS, KES, NGN, UGX and USD. Koora never adds up or averages these together: filter by Currency first, or break down by it alone.');
      for (const config of [{ groupBy: `${PAY}.attr.currency`, splitBy: employee(PAY, 'department') }, { dimension: 'department' as const }]) {
        expect((await run({ ...pay, filters: [current], ...config })).error).toMatch(/would mix pay/);
      }
      expect((await run({ ...pay, filters: [current] }, { spread: 'histogram', access: FULL_ACCESS })).error).toMatch(/would mix pay/);
      // "Amount" does not sound like pay, but in a pay dataset it is.
      expect((await run({ ...pay, filters: [current, inKes] }, { spread: 'histogram' })).error).toBe(PAY_SPREAD_ERROR);
    });

    it('shows each currency beside the others, with no total', async () => {
      const byCurrency = await run({ ...pay, filters: [current], groupBy: `${PAY}.attr.currency` });
      expect(asMap(byCurrency.breakdown)).toEqual({ UGX: 3_547_200, KES: 225_000, GHS: 33_320, USD: 2_140 });
      expect([byCurrency.value, byCurrency.hiddenGroups, badges(byCurrency)]).toEqual([null, ['GBP', 'NGN'], ['48 people', '2 groups hidden']]);
    });

    it('averages what each person is paid today, not every record of their history', async () => {
      const today = await run({ ...pay, filters: [current, inKes] });
      expect([today.value, badges(today)]).toEqual([225_000, ['KES · Monthly · 25 people']]);
      const byLevel = await run({ ...pay, filters: [current, inKes], groupBy: employee(PAY, 'level') });
      expect(asMap(byLevel.breakdown)).toEqual({ Senior: 271_500, Mid: 178_000, Junior: 65_571.43 });
      const byDepartment = await run({ ...pay, filters: [current, inKes], dimension: 'department' });
      expect(asMap(byDepartment.breakdown)).toEqual({ Engineering: 279_555.56 });
      expect(byDepartment.hiddenGroups).toHaveLength(7);
    });

    it('warns when past pay is averaged with today’s', async () => {
      const history = await run({ ...pay, filters: [inKes] });
      expect(badges(history)).toEqual(['Includes past pay', 'KES · Monthly · 33 people']);
      expect(history.filterNotes![0]!.info).toBeUndefined();
      expect(badges(await run({ ...pay, filters: [inKes], groupBy: `${PAY}.attr.effective_date`, dateLevel: 'year' }))).not.toContain('Includes past pay');
    });

    it('measures how far pay moved, across currencies, and leaves out a year with no change', async () => {
      const change = { field: `${PAY}.worked.change`, aggregation: 'average' } as const;
      expect((await run(change)).formattedValue).toBe('8.6%');
      // The change is from the record before, even when that one is outside the dates.
      const during = { dateField: `${PAY}.attr.effective_date`, dateWindow: 'custom', comparison: { type: 'previous_period' } } as const;
      expect((await run({ ...change, ...during, dateFrom: '2026-01-01', dateTo: '2026-12-31' })).formattedValue).toBe('6.44%');
      // Nobody's pay moved in these months. That is no answer, not a change of 0%.
      const quiet = await run({ ...change, ...during, dateFrom: '2026-10-01', dateTo: '2026-12-31' });
      expect([quiet.formattedValue, quiet.noData, quiet.comparison]).toEqual(['—', true, undefined]);
      const byYear = await run({ ...change, groupBy: `${PAY}.attr.effective_date`, dateLevel: 'year' });
      expect(asMap(byYear.breakdown)).toEqual({ 2020: 6.06, 2021: 6.24, 2022: 11.58, 2023: 9.61, 2024: 9.11, 2025: 8.92, 2026: 6.44 });
    });

    it('shows nothing about pay to a Member once it is restricted', async () => {
      await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, entity: PAY, key: 'amount' }, data: { restricted: true } });
      for (const config of [{ ...pay, filters: [current, inKes] }, { field: `${PAY}.worked.change`, aggregation: 'average' as const }]) {
        expect(await run(config)).toMatchObject({ value: null, error: RESTRICTED_FIELD_ERROR });
        expect((await run(config, { access: FULL_ACCESS })).value).toBeGreaterThan(0);
      }
      await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, entity: PAY, key: 'amount' }, data: { restricted: false } });
    });
  });

  describe('leave', () => {
    it('adds up days by type, by department and by month', async () => {
      expect(asMap((await run({ ...days, filters: [approved], groupBy: `${LEAVE}.attr.leave_type` })).breakdown)).toEqual({ Annual: 335, Maternity: 64, Sick: 58, Study: 43, Compassionate: 22, Paternity: 20 });
      const byDepartment = await run({ ...days, filters: [approved], dimension: 'department' });
      expect(asMap(byDepartment.breakdown)).toEqual({ Engineering: 131, Marketing: 91, Sales: 85, Product: 70, People: 53, Operations: 40, 'Customer Success': 39, Finance: 33 });
      expect([byDepartment.value, byDepartment.filterNotes]).toEqual([542, undefined]);
      const byMonth = await run({ ...days, filters: [approved], groupBy: `${LEAVE}.attr.start_date`, dateLevel: 'month' });
      expect(byMonth.breakdown!.slice(-4)).toEqual([{ label: '2026-11', value: 8 }, { label: '2026-12', value: 0 }, { label: '2027-01', value: 6 }, { label: '2027-02', value: 1 }]);
    });

    it('divides days by the average headcount of the dashboard’s dates, and follows its department', async () => {
      const perEmployee: Partial<MetricConfig> = { ...days, aggregation: 'ratio', measure: 'sum', filters: [approved], dateField: `${LEAVE}.attr.start_date`, denominator: { field: 'employee.headcount', aggregation: 'count', filters: [] } };
      const dashboard = { from: new Date('2026-01-01'), to: new Date('2026-12-31') };
      const total = await run({ ...days, filters: [approved], dateField: `${LEAVE}.attr.start_date` }, { dashboard });
      expect(total.value).toBe(208);
      const headcount = async (date: string) => (await prisma.employee.count({ where: { organisationId: orgId, startDate: { lte: new Date(date) }, OR: [{ endDate: null }, { endDate: { gt: new Date(date) } }] } }));
      const average = ((await headcount('2026-01-01')) + (await headcount('2026-12-31'))) / 2;
      expect((await run(perEmployee, { dashboard })).value).toBe(Math.round((208 / average) * 100) / 100);
      expect((await run({ ...days, filters: [approved], dateField: `${LEAVE}.attr.start_date` }, { dashboard: { ...dashboard, departments: ['Finance'] } })).value).toBe(29);
    });
  });

  it('tells the AI how to ask for the latest only', async () => {
    const hints = purposeHints(await getMetricFields(orgId)).split('\n');
    expect(hints).toHaveLength(2);
    expect(hints.find((h) => h.includes('Performance reviews'))).toContain(`for the latest ratings, add the filter ${REVIEWS}.worked.latest equals Yes`);
    expect(purposeHints(fieldsFromDefinitions([], []))).toBe('');
  });

  it('tells whoever opens “Where does this come from?” what is hidden and why', async () => {
    const fields = await getMetricFields(orgId);
    const reviews = describeMetricConfig({ ...rating, filters: [latest, ...low], rateFilters: [] } as MetricConfig, fields);
    expect(reviews.filters.join(' ')).toContain('Rating is less than 3');
    expect(reviews.notes.join(' ')).toMatch(/only for 5 people or more.*newest Cycle in which at least 5 people have a Rating|newest Cycle.*only for 5 people or more/);
    expect(describeMetricConfig({ ...pay, filters: [current, inKes], rateFilters: [] } as MetricConfig, fields).notes.join(' ')).toContain('different currencies');
  });
});
