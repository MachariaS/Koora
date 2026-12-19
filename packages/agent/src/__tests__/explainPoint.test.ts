import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { METRIC_FIELDS, type DashboardFilters, type MetricConfig } from '@koora/analytics';
import { seedNoiseOrg } from '../../../analytics/src/__tests__/fixtures';
import { explainPoint, partsOf, pointFields, pointPrompt, type PointExplanation } from '../explainPoint';

const NOW = new Date('2026-06-15T12:00:00Z');
const base = { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [] } as unknown as MetricConfig;
const HIRES: MetricConfig = { ...base, dateField: 'employee.startDate', groupBy: 'employee.startDate', dateLevel: 'month' };
const range = (from: string, to: string): DashboardFilters => ({ from: new Date(`${from}T00:00:00Z`), to: new Date(`${to}T23:59:59.999Z`) });

describe('pointFields and partsOf (no database needed)', () => {
  it("starts with the card's second breakdown and leaves out people, restricted fields and the point's own field", () => {
    const fields = {
      ...METRIC_FIELDS,
      'employee.attr.boss': { ...METRIC_FIELDS['employee.level']!, label: 'Boss', dimension: 'manager' as const },
      'employee.attr.pay': { ...METRIC_FIELDS['employee.level']!, label: 'Pay band', restricted: true },
    };
    const { keys } = pointFields({ ...HIRES, splitBy: 'employee.location' }, fields, 'employee.department');
    expect(keys[0]).toBe('employee.location');
    expect(keys).toContain('employee.level');
    for (const k of ['employee.department', 'employee.attr.boss', 'employee.attr.pay', 'application.stage']) expect(keys).not.toContain(k);
  });

  it('splits the change of an average into effects that add up to it', () => {
    const side = (value: number, cells: Array<[string, number, number]>) => ({
      value,
      cells: new Map(cells.map(([column, v, n]) => [column, { row: 'x', column, value: v, n }])),
    });
    // 20 for ten people, then 26: one slow group grew, and a single odd record hardly counts.
    const before = side(20, [['A', 10, 5], ['B', 30, 5]]);
    const now = side(26.9, [['A', 10, 2], ['B', 30, 7], ['C', 39, 1]]);
    const parts = partsOf(now, before, 'weighted');
    expect(parts.reduce((s, p) => s + p.effect, 0)).toBeCloseTo(6.9, 1);
    expect(parts.find((p) => p.label === 'C')).toMatchObject({ previous: null, current: 39, effect: 1.9 });
  });
});

describe.skipIf(!hasTestDatabase)('explainPoint', () => {
  let org: string;
  let noise: string;
  const person = (department: string, location: string, start: string, end?: string) => ({
    organisationId: org,
    fullName: `${department} ${start}`,
    department,
    location,
    startDate: new Date(`${start}T09:00:00Z`),
    ...(end ? { endDate: new Date(`${end}T09:00:00Z`) } : {}),
  });

  beforeAll(async () => {
    org = (await createTestOrg(prisma, 'Explain Point Org')).id;
    noise = await seedNoiseOrg();
    await prisma.employee.createMany({
      data: [
        person('Sales', 'Nairobi', '2026-04-05'),
        person('Engineering', 'Lagos', '2026-04-10'),
        person('Sales', 'Nairobi', '2026-05-02'),
        person('Sales', 'Nairobi', '2026-05-12'),
        person('Sales', 'Lagos', '2026-05-20'),
        person('Engineering', 'Lagos', '2026-05-21'),
        person('Engineering', 'Lagos', '2025-01-10', '2026-05-30'),
        person('Sales', 'Nairobi', '2026-06-03'),
      ],
    });
    // The same months in another organisation, which must not be counted.
    await prisma.employee.createMany({
      data: [1, 2, 3].map((d) => ({ ...person('Sales', 'Nairobi', `2026-05-0${d}`), organisationId: noise })),
    });
  });
  afterAll(async () => {
    await deleteTestOrg(prisma, org);
    await deleteTestOrg(prisma, noise);
  });

  const explain = async (config: MetricConfig, label: string, dashboard?: DashboardFilters): Promise<PointExplanation> => {
    const answer = await explainPoint(org, config, label, METRIC_FIELDS, dashboard, NOW);
    if (!answer.ok) throw new Error(answer.error);
    return answer.explanation;
  };
  const refused = async (config: MetricConfig, label: string, dashboard?: DashboardFilters) => {
    const answer = await explainPoint(org, config, label, METRIC_FIELDS, dashboard, NOW);
    return answer.ok ? null : answer.error;
  };

  it('compares a month with the one before and names the groups behind the change', async () => {
    const point = await explain(HIRES, '2026-05');
    expect(point).toMatchObject({ current: 4, previous: 2, change: 2, changePercent: 100, previousPeriod: '2026-04', basis: 'parts', notes: [] });
    const dept = point.fields.find((f) => f.field === 'employee.department')!;
    expect(dept).toMatchObject({ filterKey: 'department', parts: [{ label: 'Sales', current: 3, previous: 1, effect: 2 }] });
    const place = point.fields.find((f) => f.field === 'employee.location')!;
    expect(place.parts.reduce((s, p) => s + p.effect, 0)).toBe(2);
  });

  it('says when a month is cut short', async () => {
    expect((await explain(HIRES, '2026-06')).notes.join()).toContain('2026-06 is not over yet');
    expect((await explain(HIRES, '2026-05', range('2026-04-08', '2026-05-15'))).notes.join(' ')).toMatch(/start part way through 2026-04.*end part way through 2026-05/);
    expect((await explain(HIRES, '2026-05', range('2026-04-01', '2026-05-31'))).notes).toEqual([]);
  });

  it('compares a group with the same length of time before, under the dashboard filters', async () => {
    const byDept: MetricConfig = { ...base, dateField: 'employee.startDate', groupBy: 'employee.department' };
    const point = await explain(byDept, 'Sales', range('2026-05-01', '2026-05-31'));
    expect(point).toMatchObject({ current: 3, previous: 1, currentPeriod: '2026-05-01 to 2026-05-31', previousPeriod: '2026-03-31 to 2026-04-30' });
    const lagos = await explain(byDept, 'Sales', { ...range('2026-05-01', '2026-05-31'), filters: [{ field: 'employee.location', values: ['Lagos'] }] });
    expect(lagos).toMatchObject({ current: 1, previous: 0, changePercent: null });
  });

  it('works out an earlier headcount from who joined and who left', async () => {
    const point = await explain({ ...base, field: 'employee.headcount', groupBy: 'employee.department' }, 'Engineering', range('2026-05-01', '2026-06-15'));
    // In post: April and May hires. On 1 May: the April hire and the one who left on 30 May.
    expect(point).toMatchObject({ current: 2, previous: 2, change: 0, previousPeriod: '2026-05-01' });
    const sales = await explain({ ...base, field: 'employee.headcount', groupBy: 'employee.department' }, 'Sales', range('2026-05-01', '2026-06-15'));
    expect(sales).toMatchObject({ current: 5, previous: 1 });
    expect(sales.fields.find((f) => f.field === 'employee.location')!.parts).toEqual([
      { label: 'Nairobi', current: 4, previous: 1, effect: 3 },
      { label: 'Lagos', current: 1, previous: 0, effect: 1 },
    ]);
  });

  it('weighs the groups of a rate by how many records they have', async () => {
    const rate: MetricConfig = { ...HIRES, aggregation: 'rate', rateFilters: [{ field: 'employee.location', operator: 'equals', value: 'Nairobi' }] };
    const point = await explain(rate, '2026-05');
    expect(point).toMatchObject({ current: 50, previous: 50, change: 0, basis: 'weighted' });
    const dept = point.fields.find((f) => f.field === 'employee.department')!;
    expect(dept.parts.reduce((s, p) => s + p.effect, 0)).toBeCloseTo(0, 1);
  });

  it('says why a point cannot be compared', async () => {
    expect(await refused(HIRES, '2025-01')).toContain('first period');
    expect(await refused(HIRES, '1999-01')).toContain('not on this card');
    expect(await refused(base, 'Sales')).toContain('no breakdown');
    expect(await refused({ ...base, groupBy: 'employee.department' }, 'Sales')).toContain('no date field');
    expect(await refused({ ...base, groupBy: 'employee.department', dateField: 'employee.startDate', dateWindow: 'all_time' }, 'Sales')).toContain('all time');
    expect(await refused({ ...base, field: 'offer.baseSalary', aggregation: 'average', groupBy: 'offer.status' }, 'ACCEPTED')).toMatch(/Owner|Admin/);
  });

  it('gives the AI the numbers, and no names', async () => {
    const prompt = pointPrompt('Hires', await explain(HIRES, '2026-05'));
    expect(prompt).toContain('Before (2026-04): 2');
    expect(prompt).toContain('Sales: 1 to 3, +2');
    expect(prompt).not.toContain('Sales 2026-05-02');
  });
});
