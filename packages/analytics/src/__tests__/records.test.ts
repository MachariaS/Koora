import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { MEMBER_ACCESS, countMissing, findRecords, getMetricFields, recordQuerySchema, suggestFileLinks, visibleFields } from '..';

describe.skipIf(!hasTestDatabase)('finding records and matching files (D3.4)', () => {
  let orgId: string;
  let otherId: string;

  async function seed(name: string, tag: string) {
    const { id: organisationId } = await createTestOrg(prisma, name);
    await prisma.employee.createMany({
      data: [
        { organisationId, fullName: `Ann ${tag}`, email: `ann@${tag}.test`, department: 'Nursing', startDate: new Date('2024-01-10') },
        { organisationId, fullName: `Ben ${tag}`, email: `ben@${tag}.test`, department: 'nursing' },
        { organisationId, fullName: `Cy ${tag}`, email: null, department: 'Surgery', startDate: new Date('2025-06-01') },
        { organisationId, fullName: `Di ${tag}`, email: `di@${tag}.test`, department: '', startDate: new Date('2025-07-01'), attributes: { pay: 10 } },
      ],
    });
    const dataset = await prisma.dataset.create({ data: { organisationId, key: 'ds_visits', name: 'Visits' } });
    await prisma.fieldDefinition.createMany({
      data: [
        { organisationId, entity: 'ds_visits', key: 'clinic', label: 'Clinic', type: 'string' },
        { organisationId, entity: 'ds_visits', key: 'minutes', label: 'Minutes', type: 'number' },
        { organisationId, entity: 'employee', key: 'pay', label: 'Pay', type: 'number', restricted: true },
      ],
    });
    await prisma.datasetRow.createMany({
      data: [{ clinic: `Karen ${tag}`, minutes: 5 }, { clinic: `Karen ${tag}` }, { clinic: 'Westlands', minutes: 9 }].map((attributes) => ({ organisationId, datasetId: dataset.id, attributes })),
    });
    return organisationId;
  }
  beforeAll(async () => {
    [orgId, otherId] = [await seed('Records Org', 'mine'), await seed('Records Noise Org', 'theirs')];
  });
  afterAll(async () => {
    for (const id of [orgId, otherId]) if (id) await deleteTestOrg(prisma, id);
  });

  const ask = async (query: object) => findRecords(orgId, recordQuerySchema.parse(query), visibleFields(await getMetricFields(orgId), MEMBER_ACCESS));
  const names = async (query: object) => (await ask(query)).rows.map((r) => r.label).sort();

  it('finds who has no start date, in this organisation only', async () => {
    const found = await ask({ entity: 'employee', conditions: [{ field: 'employee.startDate', operator: 'is_null' }] });
    expect(found).toMatchObject({ checked: 4, total: 1, rows: [{ label: 'Ben mine', detail: 'Start date: empty' }] });
    expect(found.understood).toBe('Employees where Start date is empty');
  });

  it('joins gaps with any or all, and counts an empty text as missing', async () => {
    const conditions = [{ field: 'employee.email', operator: 'is_null' }, { field: 'employee.department', operator: 'is_null' }];
    expect(await names({ entity: 'employee', match: 'any', conditions })).toEqual(['Cy mine', 'Di mine']);
    expect(await names({ entity: 'employee', match: 'all', conditions })).toEqual([]);
  });

  it('matches text in any capitals, dates, and repeated values', async () => {
    expect(await names({ entity: 'employee', conditions: [{ field: 'employee.department', operator: 'equals', value: 'NURSING' }] })).toEqual(['Ann mine', 'Ben mine']);
    expect(await names({ entity: 'employee', conditions: [{ field: 'employee.startDate', operator: 'greater_than', value: '2025-06-15' }] })).toEqual(['Di mine']);
    expect(await names({ entity: 'employee', duplicatesOf: 'employee.department' })).toEqual(['Ann mine', 'Ben mine']);
  });

  it('describes the rows of a dataset by their values', async () => {
    const found = await ask({ entity: 'ds_visits', conditions: [{ field: 'ds_visits.attr.minutes', operator: 'is_null' }] });
    expect(found).toMatchObject({ checked: 3, total: 1, rows: [{ label: 'Karen mine' }] });
  });

  it('refuses restricted and unknown fields, and values that do not fit', async () => {
    const one = (field: string, operator: string, value?: unknown) => ask({ entity: 'employee', conditions: [{ field, operator, value }] });
    await expect(one('employee.attr.pay', 'is_null')).rejects.toThrow(/not a field/);
    await expect(one('ds_visits.attr.minutes', 'is_null')).rejects.toThrow(/not a field/);
    await expect(one('employee.startDate', 'greater_than', 'soon')).rejects.toThrow(/is a date/);
    await expect(one('employee.department', 'equals')).rejects.toThrow(/needs a value/);
    await expect(ask({ entity: 'ds_theirs', conditions: [{ field: 'x', operator: 'is_null' }] })).rejects.toThrow(/no dataset/);
    expect(recordQuerySchema.safeParse({ entity: 'employee' }).success).toBe(false);
  });

  it('counts gaps without naming anyone', async () => {
    const counted = await countMissing(orgId, 'employee', visibleFields(await getMetricFields(orgId), MEMBER_ACCESS));
    expect(counted.records).toBe(4);
    expect(counted.gaps).toContainEqual({ field: 'employee.startDate', label: 'Start date', missing: 1 });
    expect(JSON.stringify(counted)).not.toMatch(/Ben|@|attr\.pay/);
  });

  it('matches a new file to the organisation’s own records', async () => {
    const columns = [{ sourceField: 'Staff email', label: 'Staff email', type: 'string' }, { sourceField: 'Hours', label: 'Hours', type: 'number' }] as Parameters<typeof suggestFileLinks>[1];
    const rows = (tag: string) => ['ann', 'ann', 'ben', 'di', 'N/A'].map((who, i) => ({ 'Staff email': who === 'N/A' ? who : `${who}@${tag}.test`, Hours: i }));
    expect(await suggestFileLinks(orgId, columns, rows('mine'))).toMatchObject([{ sourceField: 'Staff email', fieldKey: 'employee.email', dataset: 'Employees', matchPercent: 80 }]);
    // Another organisation's people are never matched, nor is a restricted field.
    expect(await suggestFileLinks(orgId, columns, rows('theirs'))).toEqual([]);
    const pay = [{ sourceField: 'Pay', label: 'Pay', type: 'number' }] as typeof columns;
    expect(await suggestFileLinks(orgId, pay, [{ Pay: 10 }, { Pay: 11 }])).toEqual([]);
  });
});
