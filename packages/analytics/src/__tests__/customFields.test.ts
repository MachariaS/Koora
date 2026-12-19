import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  METRIC_FIELDS,
  describeMetricConfig,
  executeMetric,
  FULL_ACCESS,
  RESTRICTED_FIELD_ERROR,
  fieldsFromDefinitions,
  getMetricFields,
  validateMetricConfig,
} from '..';

describe('custom field registry', () => {
  const fields = {
    ...METRIC_FIELDS,
    ...fieldsFromDefinitions([
      { entity: 'employee', key: 'cost_centre', label: 'Cost centre', type: 'enum', allowedValues: ['A', 'B'], restricted: false },
      { entity: 'employee', key: 'bonus', label: 'Bonus', type: 'number', allowedValues: [], restricted: true },
      { entity: 'employee', key: 'review_date', label: 'Review date', type: 'date', allowedValues: [], restricted: false },
      { entity: 'nonsense', key: 'x', label: 'X', type: 'string', allowedValues: [], restricted: false },
    ]),
  };

  it('turns definitions into fields with the right roles', () => {
    expect(fields['employee.attr.cost_centre']).toMatchObject({ groupable: true, filterable: true, enumValues: ['A', 'B'], aggregations: ['distinct_count'] });
    expect(fields['employee.attr.bonus']).toMatchObject({ groupable: false, aggregations: ['sum', 'average', 'min', 'max'], restricted: true });
    expect(fields['employee.attr.review_date']).toMatchObject({ type: 'date', groupable: false });
    expect(fields['nonsense.attr.x']).toBeUndefined();
  });

  it('accepts custom fields only with the organisation registry', () => {
    const config = { field: 'employee.attr.bonus', aggregation: 'sum', groupBy: 'employee.attr.cost_centre' };
    expect(validateMetricConfig(config).ok).toBe(false);
    expect(validateMetricConfig(config, fields).ok).toBe(true);
    expect(validateMetricConfig({ field: 'employee.count', aggregation: 'count', groupBy: 'employee.attr.bonus' }, fields).ok).toBe(false);
  });

  it('names custom fields in the source description', () => {
    const checked = validateMetricConfig({ field: 'employee.attr.bonus', aggregation: 'average' }, fields);
    if (!checked.ok) throw new Error(checked.error);
    const described = describeMetricConfig(checked.config, fields);
    expect(described.formula).toBe('Average of bonus across employees.');
    expect(described.notes.join(' ')).toContain('"Bonus"');
  });
});

describe.skipIf(!hasTestDatabase)('metrics on custom fields', () => {
  let orgId: string;
  let otherOrgId: string;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Custom fields')).id;
    otherOrgId = (await createTestOrg(prisma, 'Custom fields other')).id;

    for (const id of [orgId, otherOrgId]) {
      await prisma.fieldDefinition.createMany({
        data: [
          { organisationId: id, entity: 'employee', key: 'cost_centre', label: 'Cost centre', type: 'string' },
          { organisationId: id, entity: 'employee', key: 'bonus', label: 'Bonus', type: 'number' },
          { organisationId: id, entity: 'employee', key: 'review_date', label: 'Review date', type: 'date' },
        ],
      });
    }

    const recent = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const older = new Date(Date.now() - 45 * 86_400_000).toISOString();
    await prisma.employee.createMany({
      data: [
        { organisationId: orgId, fullName: 'A', department: 'Eng', attributes: { cost_centre: 'CC1', bonus: 100, review_date: recent } },
        { organisationId: orgId, fullName: 'B', department: 'Eng', attributes: { cost_centre: 'CC1', bonus: 300, review_date: older } },
        { organisationId: orgId, fullName: 'C', department: 'Ops', attributes: { cost_centre: 'CC2', bonus: 50 } },
        { organisationId: orgId, fullName: 'D', department: 'Ops', status: 'INACTIVE', attributes: { cost_centre: 'CC2' } },
        { organisationId: orgId, fullName: 'E', department: 'Ops' },
        // The other organisation's rows must never show up.
        { organisationId: otherOrgId, fullName: 'X', department: 'Eng', attributes: { cost_centre: 'CC1', bonus: 9999, review_date: recent } },
      ],
    });
  });

  afterAll(async () => {
    await deleteTestOrg(prisma, orgId);
    await deleteTestOrg(prisma, otherOrgId);
  });

  it('loads the organisation registry', async () => {
    const fields = await getMetricFields(orgId);
    expect(fields['employee.attr.bonus']?.label).toBe('Bonus');
    expect(fields['employee.department']).toBeDefined();
  });

  it('sums, averages and groups a custom number field', async () => {
    const sum = await executeMetric(orgId, { field: 'employee.attr.bonus', aggregation: 'sum' });
    expect(sum.value).toBe(450);

    const avg = await executeMetric(orgId, {
      field: 'employee.attr.bonus',
      aggregation: 'average',
      filters: [{ field: 'employee.department', operator: 'equals', value: 'Eng' }],
    });
    expect(avg.value).toBe(200);

    const grouped = await executeMetric(orgId, { field: 'employee.count', aggregation: 'count', groupBy: 'employee.attr.cost_centre' });
    expect(grouped.value).toBe(5);
    expect(grouped.breakdown).toEqual([
      { label: 'CC1', value: 2 },
      { label: 'CC2', value: 2 },
    ]);
  });

  it('filters, rates and date windows on custom fields', async () => {
    const filtered = await executeMetric(orgId, {
      field: 'employee.count',
      aggregation: 'count',
      filters: [
        { field: 'employee.attr.cost_centre', operator: 'equals', value: 'CC2' },
        { field: 'employee.status', operator: 'equals', value: 'ACTIVE' },
      ],
    });
    expect(filtered.value).toBe(1);

    const rate = await executeMetric(orgId, {
      field: 'employee.count',
      aggregation: 'rate',
      rateFilters: [{ field: 'employee.attr.bonus', operator: 'greater_than', value: 75 }],
    });
    expect(rate.value).toBe(40);

    const windowed = await executeMetric(orgId, {
      field: 'employee.count',
      aggregation: 'count',
      dateField: 'employee.attr.review_date',
      dateWindow: 'last_30',
      comparison: { type: 'previous_period' },
    });
    expect(windowed.value).toBe(1);
    expect(windowed.comparison).toMatchObject({ previousValue: 1, direction: 'flat' });
  });

  it('counts distinct custom values and divides by a custom-field part', async () => {
    const distinct = await executeMetric(orgId, { field: 'employee.attr.cost_centre', aggregation: 'distinct_count' });
    expect(distinct.value).toBe(2);

    const perDept = await executeMetric(orgId, {
      field: 'employee.attr.cost_centre',
      aggregation: 'distinct_count',
      groupBy: 'employee.department',
    });
    expect(perDept.breakdown).toEqual([
      { label: 'Eng', value: 1 },
      { label: 'Ops', value: 1 },
    ]);

    // Bonus paid per person with a cost centre: 450 / 4.
    const ratio = await executeMetric(orgId, {
      field: 'employee.attr.bonus',
      aggregation: 'ratio',
      measure: 'sum',
      denominator: { field: 'employee.count', filters: [{ field: 'employee.attr.cost_centre', operator: 'is_not_null' }] },
    });
    expect(ratio.value).toBe(112.5);
  });

  it('never reads another organisation', async () => {
    const other = await executeMetric(otherOrgId, { field: 'employee.attr.bonus', aggregation: 'sum' });
    expect(other.value).toBe(9999);
    const mine = await executeMetric(orgId, { field: 'employee.attr.bonus', aggregation: 'max' });
    expect(mine.value).toBe(300);
  });

  it('rejects a custom field the organisation does not have', async () => {
    const result = await executeMetric(orgId, { field: 'employee.attr.salary_band', aggregation: 'count' });
    expect(result.error).toMatch(/Unknown field/);
  });

  it('refuses a restricted field as the second breakdown (D2.1)', async () => {
    const where = { organisationId: orgId, key: 'cost_centre' };
    const config = { field: 'employee.count', aggregation: 'count', groupBy: 'employee.department', splitBy: 'employee.attr.cost_centre' };
    expect((await executeMetric(orgId, config)).split?.cells.length).toBeGreaterThan(0);
    await prisma.fieldDefinition.updateMany({ where, data: { restricted: true } });
    try {
      expect(await executeMetric(orgId, config)).toMatchObject({ value: null, error: RESTRICTED_FIELD_ERROR });
      expect((await executeMetric(orgId, config, undefined, FULL_ACCESS)).split).toBeDefined();
    } finally {
      await prisma.fieldDefinition.updateMany({ where, data: { restricted: false } });
    }
  });

  it('keeps a restricted custom field from members, in that organisation only (F3.6)', async () => {
    await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, key: 'bonus' }, data: { restricted: true } });
    try {
      const config = { field: 'employee.attr.bonus', aggregation: 'max' };
      expect((await executeMetric(orgId, config)).error).toBe(RESTRICTED_FIELD_ERROR);
      expect((await executeMetric(orgId, config, undefined, FULL_ACCESS)).value).toBe(300);
      // As a breakdown the field is refused too.
      const grouped = await executeMetric(orgId, { field: 'employee.count', aggregation: 'count', filters: [{ field: 'employee.attr.bonus', operator: 'greater_than', value: 0 }] });
      expect(grouped.error).toBe(RESTRICTED_FIELD_ERROR);
      // The other organisation's field of the same key is not restricted.
      expect((await executeMetric(otherOrgId, config)).value).toBe(9999);
    } finally {
      await prisma.fieldDefinition.updateMany({ where: { organisationId: orgId, key: 'bonus' }, data: { restricted: false } });
    }
  });
});
