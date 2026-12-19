import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  FULL_ACCESS,
  METRIC_FIELDS,
  createCalculatedField,
  describeMetricConfig,
  executeMetric,
  fieldsFromDefinitions,
  filterKeyFor,
  getMetricFields,
  listCalculatedFields,
  previewFormula,
  removeCalculatedField,
  restoreCalculatedField,
  restrictedFieldsUsed,
  updateCalculatedField,
  validateMetricConfig,
} from '..';
import { seedAnalyticsOrg, seedNoiseOrg } from './fixtures';

const TENURE = 'days_between([Start date], if_blank([End date], today()))';
const asMap = (items?: Array<{ label: string; value: number }>) => Object.fromEntries((items ?? []).map((b) => [b.label, b.value]));

describe('calculated fields in the registry (D1.5)', () => {
  const calc = (formula: string, entity = 'employee') => fieldsFromDefinitions([], [], [], [{ entity, key: 'x', label: 'X', formula }])[`${entity}.calc.x`];

  it('gives each kind of result the roles it can play', () => {
    expect(calc('year([employee.startDate])')).toMatchObject({ type: 'number', groupable: false, aggregations: ['sum', 'average', 'min', 'max'] });
    expect(calc('upper([employee.department])')).toMatchObject({ type: 'string', groupable: true, aggregations: ['distinct_count'] });
    expect(calc('if_blank([employee.endDate], today())')).toMatchObject({ type: 'date', groupable: false, filterable: true });
    expect(calc('is_blank([employee.endDate])')!.calc!.run({ endDate: null })).toBe('Yes');
  });

  it('is restricted when anything it reads is', () => {
    expect(calc('[offer.baseSalary] * 12', 'offer')!.restricted).toBe(true);
    expect(calc('[employee.startDate]')!.restricted).toBeUndefined();
  });

  it('leaves out a formula that no longer works, reads another dataset or reads another formula', () => {
    expect(calc('[employee.attr.gone] + 1')).toBeUndefined();
    expect(calc('[offer.baseSalary] + 1')).toBeUndefined();
    expect(calc('[employee.calc.x] + 1')).toBeUndefined();
    expect(calc('[Employee count] + 1')).toBeUndefined();
  });

  it('is not offered as a filter for a whole dashboard', () => {
    const fields = { ...METRIC_FIELDS, 'employee.calc.x': calc('upper([employee.department])')! };
    expect(filterKeyFor('employee.calc.x', fields)).toBeNull();
  });
});

describe.skipIf(!hasTestDatabase)('calculated fields on real records (D1.5)', () => {
  let orgId: string;
  let otherId: string;
  let bandKey: string;
  beforeAll(async () => {
    orgId = await seedAnalyticsOrg();
    otherId = await seedNoiseOrg();
    const make = (label: string, formula: string, entity = 'employee') => createCalculatedField(orgId, 'u1', { entity, label, formula });
    await make('Tenure in days', TENURE);
    bandKey = `employee.calc.${(await make('Tenure band', `band(${TENURE}, 30, 250)`)).key}`;
    await make('Exit or today', 'if_blank([End date], today())');
    await make('Yearly pay', '[Offer base salary] * 12', 'offer');
  });
  afterAll(async () => {
    for (const id of [orgId, otherId]) if (id) await deleteTestOrg(prisma, id);
  });
  const run = (config: Record<string, unknown>, id = orgId) => executeMetric(id, config, undefined, FULL_ACCESS);

  it('can be measured, only over this organisation’s records', async () => {
    // Days: 400, 10, 200, 280, 45, 5.
    expect((await run({ field: 'employee.calc.tenure_in_days', aggregation: 'sum' })).value).toBe(940);
    expect((await run({ field: 'employee.calc.tenure_in_days', aggregation: 'max', groupBy: 'employee.department' })).breakdown).toEqual([
      { label: 'Engineering', value: 400 },
      { label: 'Sales', value: 280 },
      { label: 'Marketing', value: 5 },
    ]);
  });

  it('can break down, split, filter and date a card', async () => {
    const count = { field: 'employee.count', aggregation: 'count' };
    expect(asMap((await run({ ...count, groupBy: bandKey })).breakdown)).toEqual({ 'Under 30': 2, '30 to under 250': 2, '250 and over': 2 });
    const split = await run({ ...count, groupBy: 'employee.department', splitBy: bandKey });
    expect(split.split!.cells.find((c) => c.row === 'Marketing' && c.column === 'Under 30')?.value).toBe(1);
    expect((await run({ ...count, filters: [{ field: 'employee.calc.tenure_in_days', operator: 'greater_than', value: 199 }] })).value).toBe(3);
    const year = new Date().getUTCFullYear();
    const dated = await run({ ...count, dateField: 'employee.calc.exit_or_today', dateWindow: 'custom', dateFrom: `${year - 1}-01-01`, dateTo: `${year + 1}-01-01` });
    expect(dated.value).toBe(6);
  });

  it('belongs to one organisation', async () => {
    expect(await listCalculatedFields(otherId)).toEqual([]);
    expect((await run({ field: 'employee.calc.tenure_in_days', aggregation: 'sum' }, otherId)).error).toMatch(/Unknown field/);
    const [mine] = await listCalculatedFields(orgId);
    const change = { label: 'Hijacked', formula: '[Department]' };
    await expect(updateCalculatedField(otherId, mine!.id, change)).rejects.toMatchObject({ status: 404 });
    await expect(removeCalculatedField(otherId, mine!.id)).rejects.toMatchObject({ status: 404 });
    const preview = await previewFormula(otherId, 'employee', '[Department]');
    expect(preview.samples).toEqual([{ inputs: ['Engineering'], result: 'Engineering' }]);
  });

  it('keeps restricted numbers from Members', async () => {
    const fields = await getMetricFields(orgId);
    const checked = validateMetricConfig({ field: 'offer.calc.yearly_pay', aggregation: 'average' }, fields);
    if (!checked.ok) throw new Error(checked.error);
    expect(restrictedFieldsUsed(checked.config, fields)).toHaveLength(1);
    expect((await executeMetric(orgId, checked.config, undefined, { restricted: false })).error).toMatch(/restricted/);
  });

  it('tries a formula on sample records before saving', async () => {
    const p = await previewFormula(orgId, 'employee', 'if([employee.level] = "L3", 1, 0)');
    expect(p).toMatchObject({ type: 'number', inputs: ['Level'], formula: 'if([Level] = "L3", 1, 0)', restricted: false });
    expect(p.samples).toHaveLength(6);
    expect(p.samples.filter((s) => s.result === 1)).toHaveLength(2);
    await expect(previewFormula(orgId, 'employee', '[Level] + 1')).rejects.toMatchObject({ status: 422 });
    await expect(previewFormula(orgId, 'ds_nope', '[Level]')).rejects.toMatchObject({ status: 404 });
  });

  it('shows labels, explains itself, and refuses clashing or sensitive names', async () => {
    const list = await listCalculatedFields(orgId);
    expect(list.find((f) => f.label === 'Tenure in days')).toMatchObject({ formula: TENURE, dataset: 'Employees', type: 'number' });
    const fields = await getMetricFields(orgId);
    const checked = validateMetricConfig({ field: 'employee.count', aggregation: 'count', groupBy: bandKey }, fields);
    if (!checked.ok) throw new Error(checked.error);
    expect(describeMetricConfig(checked.config, fields).notes.join(' ')).toContain(`"Tenure band" is worked out for each row as: band(${TENURE}, 30, 250)`);
    const make = (label: string) => createCalculatedField(orgId, 'u1', { entity: 'employee', label, formula: '[Level]' });
    await expect(make('department')).rejects.toMatchObject({ status: 409 });
    await expect(make('Religion group')).rejects.toMatchObject({ status: 422 });
    await expect(make('a [b]')).rejects.toMatchObject({ status: 422 });
  });

  it('can be changed, removed and put back', async () => {
    const f = await createCalculatedField(orgId, 'u1', { entity: 'employee', label: 'Start year', formula: 'year([Start date])' });
    const key = `employee.calc.${f.key}`;
    await updateCalculatedField(orgId, f.id, { label: 'Joining year', formula: 'year([Start date]) + 0' });
    expect((await getMetricFields(orgId))[key]!.label).toBe('Joining year');
    await expect(updateCalculatedField(orgId, f.id, { label: 'Joining year', formula: '[Level]' })).rejects.toMatchObject({ status: 409 });
    await removeCalculatedField(orgId, f.id);
    expect((await getMetricFields(orgId))[key]).toBeUndefined();
    const second = await createCalculatedField(orgId, 'u1', { entity: 'employee', label: 'Start year', formula: 'year([Start date])' });
    expect(second.key).toBe('start_year_2');
    await restoreCalculatedField(orgId, f.id);
    expect((await getMetricFields(orgId))[key]!.label).toBe('Joining year');
  });
});
