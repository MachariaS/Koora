import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  FULL_ACCESS,
  RESTRICTED_FIELD_ERROR,
  checkDatasetLink,
  createCalculatedField,
  createDatasetLink,
  describeMetricSource,
  executeMetric,
  fieldsFromDefinitions,
  filterKeyFor,
  getMetricFields,
  listDatasetLinks,
  removeDatasetLink,
  restoreDatasetLink,
  suggestDatasetLinks,
} from '..';

const def = (entity: string, key: string, label: string, type = 'string', restricted = false) => ({ entity, key, label, type, allowedValues: [], restricted });
const asMap = (items?: Array<{ label: string; value: number }>) => Object.fromEntries((items ?? []).map((b) => [b.label, b.value]));

describe('linked fields in the registry (D1.4)', () => {
  const datasets = [{ key: 'ds_visits', name: 'Visits', timeColumn: null, grain: null }];
  const defs = [def('ds_visits', 'staff', 'Staff email'), def('ds_visits', 'lead', 'Lead email'), def('employee', 'pay', 'Pay', 'number', true)];
  const link = (id: string, fromField: string, toField: string) => ({ id, fromField, toField });

  it('gives the many side the fields, and the one side a count', () => {
    const fields = fieldsFromDefinitions(defs, datasets, [], [], [link('l1', 'ds_visits.attr.staff', 'employee.email')]);
    expect(fields['ds_visits.rel.l1.employee.department']).toMatchObject({ label: 'Department (Employees)', model: 'ds_visits', groupable: true });
    expect(fields['ds_visits.rel.l1.employee.department']!.dimension).toBeUndefined();
    expect(fields['employee.rel.l1.count']).toMatchObject({ label: 'Number of Visits', model: 'employee', type: 'number' });
    expect(fields['ds_visits.rel.l1.employee.attr.pay']!.restricted).toBe(true);
    expect(filterKeyFor('ds_visits.rel.l1.employee.department', fields)).toBeNull();
    // Emails and names match records; they are not fields a card can show.
    expect(Object.keys(fields).some((k) => k.endsWith('.email') || k.endsWith('.fullName'))).toBe(false);
  });

  it('names the route when two links join the same datasets', () => {
    const fields = fieldsFromDefinitions(defs, datasets, [], [], [
      link('l1', 'ds_visits.attr.staff', 'employee.email'),
      link('l2', 'ds_visits.attr.lead', 'employee.email'),
    ]);
    expect(fields['ds_visits.rel.l1.employee.department']!.label).toBe('Department (Employees via Staff email)');
    expect(fields['ds_visits.rel.l2.employee.department']!.label).toBe('Department (Employees via Lead email)');
  });

  it('adds nothing for a link whose field is gone, and restricts everything behind a restricted match', () => {
    expect(Object.keys(fieldsFromDefinitions(defs, datasets, [], [], [link('l1', 'ds_visits.attr.gone', 'employee.email')])).some((k) => k.includes('.rel.'))).toBe(false);
    const fields = fieldsFromDefinitions(defs, datasets, [], [], [link('l1', 'ds_visits.attr.staff', 'employee.attr.pay')]);
    expect(fields['ds_visits.rel.l1.employee.department']!.restricted).toBe(true);
    expect(fields['employee.rel.l1.count']!.restricted).toBe(true);
  });
});

describe.skipIf(!hasTestDatabase)('links between datasets (D1.4)', () => {
  let orgId: string;
  let otherId: string;
  let linkId: string;

  async function seed(name: string) {
    const org = await createTestOrg(prisma, name);
    const organisationId = org.id;
    await prisma.employee.createMany({
      data: [
        { organisationId, fullName: 'Ann', email: 'Ann@x.test', department: 'Nursing' },
        { organisationId, fullName: 'Ben', email: 'ben@x.test', department: 'Surgery' },
        { organisationId, fullName: 'Cy', email: 'cy@x.test', department: 'Surgery' },
      ],
    });
    const dataset = await prisma.dataset.create({ data: { organisationId, key: 'ds_visits', name: 'Visits' } });
    await prisma.fieldDefinition.createMany({
      data: [def('ds_visits', 'staff', 'Staff email'), def('ds_visits', 'minutes', 'Minutes', 'number'), def('ds_visits', 'clinic', 'Clinic')].map((d) => ({ organisationId, ...d })),
    });
    const rows: Array<[string | null, number, string]> = [
      ['ann@x.test ', 10, 'A'],
      ['ANN@x.test', 20, 'B'],
      ['ben@x.test', 30, 'A'],
      ['nobody@x.test', 40, 'A'],
      [null, 50, 'B'],
    ];
    await prisma.datasetRow.createMany({
      data: rows.map(([staff, minutes, clinic]) => ({ organisationId, datasetId: dataset.id, attributes: { ...(staff ? { staff } : {}), minutes, clinic } })),
    });
    return organisationId;
  }

  beforeAll(async () => {
    [orgId, otherId] = [await seed('Links Org'), await seed('Links Noise Org')];
  });
  afterAll(async () => {
    for (const id of [orgId, otherId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('suggests the link from names and values in common', async () => {
    const [first, ...rest] = await suggestDatasetLinks(orgId);
    expect(first).toMatchObject({ from: { key: 'ds_visits.attr.staff' }, to: { key: 'employee.email' }, rows: 5, matched: 3, blank: 1, matchPercent: 60 });
    expect(rest).toEqual([]);
  });

  it('works out which side is unique, whichever way round it is asked', async () => {
    const check = await checkDatasetLink(orgId, 'employee.email', 'ds_visits.attr.staff');
    expect([check.from.key, check.to.key]).toEqual(['ds_visits.attr.staff', 'employee.email']);
  });

  it('refuses many-to-many, unmatched and unknown fields, saying why', async () => {
    await prisma.datasetRow.updateMany({ where: { organisationId: otherId }, data: { attributes: { clinic: 'Surgery' } } });
    await expect(checkDatasetLink(otherId, 'ds_visits.attr.clinic', 'employee.department')).rejects.toThrow(/Both sides repeat/);
    await expect(checkDatasetLink(orgId, 'ds_visits.attr.clinic', 'employee.email')).rejects.toThrow(/nothing would match/);
    await expect(checkDatasetLink(orgId, 'ds_visits.attr.gone', 'employee.email')).rejects.toMatchObject({ status: 404 });
    await expect(checkDatasetLink(orgId, 'employee.startDate', 'employee.email')).rejects.toMatchObject({ status: 404 });
  });

  it('measures one dataset by the other, without double counting', async () => {
    const { link } = await createDatasetLink(orgId, 'u1', 'employee.email', 'ds_visits.attr.staff');
    linkId = link.id;
    const department = `ds_visits.rel.${linkId}.employee.department`;
    const visits = { field: 'ds_visits.count', aggregation: 'count', filters: [] };
    const grouped = await executeMetric(orgId, { ...visits, groupBy: department });
    expect(grouped.value).toBe(5);
    expect(asMap(grouped.breakdown)).toEqual({ Nursing: 2, Surgery: 1 });
    expect(asMap((await executeMetric(orgId, { ...visits, field: 'ds_visits.attr.minutes', aggregation: 'sum', groupBy: department })).breakdown)).toEqual({ Nursing: 30, Surgery: 30 });
    expect((await executeMetric(orgId, { ...visits, filters: [{ field: department, operator: 'equals', value: 'Surgery' }] })).value).toBe(1);

    const count = `employee.rel.${linkId}.count`;
    const perPerson = await executeMetric(orgId, { field: count, aggregation: 'average', filters: [], groupBy: 'employee.department' });
    expect(perPerson.value).toBe(1);
    expect(asMap(perPerson.breakdown)).toEqual({ Nursing: 2, Surgery: 0.5 });
    expect((await executeMetric(orgId, { field: 'employee.count', aggregation: 'count', filters: [{ field: count, operator: 'equals', value: 0 }] })).value).toBe(1);
  });

  it('reads calculated fields of the linked dataset, and keeps restricted ones from Members', async () => {
    const calc = await createCalculatedField(orgId, 'u1', { entity: 'employee', label: 'Dept caps', formula: 'upper([Department])' });
    const groupBy = `ds_visits.rel.${linkId}.employee.calc.${calc.key}`;
    const config = { field: 'ds_visits.count', aggregation: 'count', filters: [], groupBy };
    expect(asMap((await executeMetric(orgId, config)).breakdown)).toEqual({ NURSING: 2, SURGERY: 1 });

    await prisma.fieldDefinition.create({ data: { organisationId: orgId, ...def('employee', 'grade', 'Grade', 'string', true) } });
    const hidden = { ...config, groupBy: `ds_visits.rel.${linkId}.employee.attr.grade` };
    expect((await executeMetric(orgId, hidden)).error).toBe(RESTRICTED_FIELD_ERROR);
    expect((await executeMetric(orgId, hidden, undefined, FULL_ACCESS)).error).toBeUndefined();
  });

  it('says in the source how the datasets were matched', async () => {
    const source = await describeMetricSource(orgId, {
      kind: 'custom',
      config: { field: 'ds_visits.count', aggregation: 'count', filters: [], groupBy: `ds_visits.rel.${linkId}.employee.department` },
    });
    expect(source.datasets.map((d) => d.label)).toEqual(['Visits', 'Employees']);
    expect(source.notes.join(' ')).toContain('Visits Staff email is matched with Employees Email');
    expect(source.notes.join(' ')).toContain('3 of 5 Visits records have a match in Employees.');
  });

  it('leaves a value unmatched once it fits two records, and says so', async () => {
    const twin = await prisma.employee.create({ data: { organisationId: orgId, fullName: 'Ann again', email: 'ann@x.test', department: 'Nursing' } });
    const config = { field: 'ds_visits.count', aggregation: 'count', filters: [], groupBy: `ds_visits.rel.${linkId}.employee.department` };
    expect(asMap((await executeMetric(orgId, config)).breakdown)).toEqual({ Surgery: 1 });
    expect((await executeMetric(orgId, { field: `employee.rel.${linkId}.count`, aggregation: 'sum', filters: [] })).value).toBe(1);
    expect((await listDatasetLinks(orgId))[0]).toMatchObject({ check: { matched: 1, repeated: 1 }, problem: expect.stringContaining('more than one record') });
    await prisma.employee.delete({ where: { id: twin.id } });
  });

  it('belongs to one organisation, is not made twice, and can be removed and put back', async () => {
    expect(Object.keys(await getMetricFields(otherId)).some((k) => k.includes('.rel.'))).toBe(false);
    await expect(removeDatasetLink(otherId, linkId)).rejects.toMatchObject({ status: 404 });
    await expect(createDatasetLink(orgId, 'u1', 'ds_visits.attr.staff', 'employee.email')).rejects.toMatchObject({ status: 409 });
    expect(await suggestDatasetLinks(orgId)).toEqual([]);
    await removeDatasetLink(orgId, linkId);
    expect(await listDatasetLinks(orgId)).toEqual([]);
    const config = { field: 'ds_visits.count', aggregation: 'count', filters: [], groupBy: `ds_visits.rel.${linkId}.employee.department` };
    expect((await executeMetric(orgId, config)).error).toBeTruthy();
    await restoreDatasetLink(orgId, linkId);
    expect((await executeMetric(orgId, config)).error).toBeUndefined();
  });
});
