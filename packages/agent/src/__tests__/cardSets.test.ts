import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedPeopleSample } from '@koora/db/src/testingSample';
import { FULL_ACCESS, executeMetric, getMetricFields, purposedDatasets, validateMetricConfig, type MetricConfig, type MetricFieldRegistry, type MetricResult } from '@koora/analytics';
import { cardSetFor, journeySet, type CardSet, type CardSetDataset } from '../cardSets';
import { GRID_COLUMNS } from '../layout';
import { visualSpecSchema } from '../visual';

const values = (r: MetricResult) => Object.fromEntries((r.breakdown ?? []).map((b) => [b.label, b.value]));

/** Every row is full and no two cards overlap. */
function expectTidy({ layout: { widgets } }: CardSet) {
  for (const y of new Set(widgets.map((w) => w.y))) {
    const row = widgets.filter((w) => w.y === y).sort((a, b) => a.x - b.x);
    expect(row.reduce((x, w) => (expect(w.x).toBe(x), x + w.w), 0)).toBe(GRID_COLUMNS);
    expect(new Set(row.map((w) => w.h)).size).toBe(1);
  }
}

describe.skipIf(!hasTestDatabase)('ready-made dashboards for performance, pay and leave (F5)', () => {
  let orgId: string;
  let fields: MetricFieldRegistry;
  let datasets: CardSetDataset[];
  const of = (purpose: string) => datasets.find((d) => d.purpose === purpose)!;
  const run = async (set: CardSet) => {
    const out: Record<string, MetricResult> = {};
    for (const w of set.layout.widgets.filter((x) => x.widgetType === 'custom-card')) {
      const config = w.config.metricConfig as MetricConfig;
      const visual = w.config.visual && visualSpecSchema.parse(w.config.visual);
      expect(validateMetricConfig(config, fields), w.config.title).toMatchObject({ ok: true });
      out[w.config.title as string] = await executeMetric(orgId, config, fields, FULL_ACCESS, undefined, visual?.chart === 'histogram' ? 'histogram' : undefined);
    }
    return out;
  };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Card Sets Org')).id;
    await seedPeopleSample(prisma, orgId);
    [fields, datasets] = await Promise.all([getMetricFields(orgId), purposedDatasets(orgId)]);
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('shows the figures the sample workbook should give for performance', async () => {
    const set = cardSetFor(of('performance'), fields);
    expect([set.name, set.leftOut]).toEqual(['Performance', []]);
    expectTidy(set);
    const cards = await run(set);
    expect(Object.keys(cards)).toEqual(['Average rating', 'Rated 2 or below', 'How ratings are spread', 'Average rating by department', 'Average rating by review period']);
    expect(cards['Average rating']).toMatchObject({ formattedValue: '2.95', filterNotes: [{ badge: '2026 H1 · 41 reviews' }] });
    expect(cards['Rated 2 or below']!.value).toBe(39.02);
    expect(cards['How ratings are spread']!.spread).toMatchObject({ kind: 'histogram', count: 41 });
    expect(values(cards['Average rating by department']!)).toEqual({ Engineering: 2.64, Sales: 3, 'Customer Success': 3 });
    expect(Object.keys(values(cards['Average rating by review period']!))).toEqual(['2024 H1', '2024 H2', '2025 H1', '2025 H2', '2026 H1']);
  });

  it('counts a rating of 2.5 as above 2', async () => {
    const low = cardSetFor({ ...of('performance'), roles: { ...of('performance').roles, low: 2.5 } }, fields);
    expect(low.layout.widgets[1]!.config).toMatchObject({ title: 'Rated 2.5 or below', metricConfig: { rateFilters: [{ operator: 'between', value: [0, 2.5] }] } });
  });

  it('keeps pay to one currency, and says which in the title', async () => {
    const set = cardSetFor(of('pay'), fields);
    expect([set.name, set.leftOut]).toEqual(['Pay (KES)', []]);
    expectTidy(set);
    const cards = await run(set);
    expect(cards['Average pay (KES, monthly)']!.value).toBe(225_000);
    expect(cards['Average pay change']!.formattedValue).toBe('8.6%');
    expect(values(cards['Average pay by department (KES, monthly)']!)).toEqual({ Engineering: 279_555.56 });
    expect(values(cards['Average pay by level (KES, monthly)']!)).toEqual({ Senior: 271_500, Mid: 178_000, Junior: 65_571.43 });
    expect(Object.keys(values(cards['Average pay change by year']!))).toHaveLength(7);
  });

  it('counts only approved leave', async () => {
    const set = cardSetFor(of('leave'), fields);
    expect([set.name, set.leftOut]).toEqual(['Leave', []]);
    expectTidy(set);
    const cards = await run(set);
    expect(cards['Days of leave']!.value).toBe(542);
    expect(values(cards['Days of leave by type']!)).toEqual({ Annual: 335, Maternity: 64, Sick: 58, Study: 43, Compassionate: 22, Paternity: 20 });
    expect(values(cards['Days of leave by department']!).Engineering).toBe(131);
    expect(cards['Days of leave by month']!.breakdownKind).toBe('time');
    const perEmployee = cards['Days of leave per employee']!;
    expect(perEmployee.error).toBeUndefined();
    expect(perEmployee.value).toBeGreaterThan(0);
  });

  it('leaves out and names a card whose column or link is missing', async () => {
    const reviews = of('performance');
    const person = `${reviews.key}.attr.${reviews.roles.columns.person}`;
    const unlinked = Object.fromEntries(Object.entries(fields).filter(([, f]) => f.related?.own.key !== person)) as MetricFieldRegistry;
    const { period: _period, date: _date, ...columns } = reviews.roles.columns;
    const set = cardSetFor({ ...reviews, roles: { ...reviews.roles, columns } }, unlinked);
    expect(set.leftOut.map((l) => l.title)).toEqual(['Average rating by department', 'Average rating by review period']);
    expect(set.layout.widgets.map((w) => w.config.title)).toEqual(['Average rating', 'Rated 2 or below', 'How ratings are spread']);
    expectTidy(set);

    const byDate = cardSetFor({ ...reviews, roles: { ...reviews.roles, columns: { ...columns, date: reviews.roles.columns.date } } }, fields);
    expect(byDate.layout.widgets.at(-1)!.config).toMatchObject({ title: 'Average rating by quarter', metricConfig: { dateLevel: 'quarter' } });
  });

  describe('from hire to performance', () => {
    const facts = { employees: 60, roles: 12, applications: 200, offers: 20 };

    it('follows people from applying to how they are rated', async () => {
      const set = journeySet(facts, datasets, fields, true)!;
      expect(set.leftOut).toEqual([]);
      expectTidy(set);
      expect(set.layout.widgets.map((w) => w.config.title ?? w.widgetType)).toEqual([
        'kpi-time-to-fill',
        'kpi-offer-acceptance',
        'kpi-hires',
        'chart-pipeline-funnel',
        'chart-retention-cohorts',
        'Average rating by year hired',
        'Average rating by department',
        'Average pay change by year',
        'Days of leave by month',
      ]);
      const cards = await run(set);
      for (const [title, r] of Object.entries(cards)) expect(r.error, title).toBeUndefined();
      expect(cards['Average rating by year hired']!.breakdownKind).toBe('time');
    });

    it('leaves pay out for someone who may not see it, without saying it exists', () => {
      const set = journeySet(facts, datasets, fields, false)!;
      expect(JSON.stringify(set)).not.toMatch(/pay/i);
    });

    it('uses only what there is, names the rest, and is not offered with nothing', () => {
      const set = journeySet({ employees: 60, roles: 0, applications: 0, offers: 0 }, [of('leave')], fields, false)!;
      expect(set.layout.widgets.map((w) => w.config.title ?? w.widgetType)).toEqual(['kpi-hires', 'chart-retention-cohorts', 'Days of leave by month']);
      expect(set.leftOut.map((l) => l.needs)).toEqual(['your jobs', 'your offers', 'your applications', 'a dataset of performance reviews', 'a dataset of performance reviews']);
      expectTidy(set);
      expect(journeySet({ employees: 0, roles: 0, applications: 0, offers: 0 }, [], fields, true)).toBeNull();
    });
  });
});
