import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dimensionAcceptsType, dimensionValueKey, prisma, suggestDimension } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  DimensionError,
  METRIC_FIELDS,
  addDimensionAlias,
  canonicaliserFrom,
  describeMetricConfig,
  dimensionFieldFor,
  executeMetric,
  fieldsFromDefinitions,
  getDimensionSettings,
  linkDimensionField,
  removeDimensionAlias,
  unlinkDimensionField,
  validateMetricConfig,
  type MetricConfig,
} from '..';

describe('shared dimension helpers (F3.3)', () => {
  it('matches values ignoring case, accents, punctuation and spacing', () => {
    expect(dimensionValueKey('  Kiambu  Rd. ')).toBe('kiambu rd');
    expect(dimensionValueKey('Müranga')).toBe('muranga');
    expect(dimensionValueKey('KIAMBU-RD')).toBe(dimensionValueKey('kiambu rd'));
  });

  it('accepts a date for the month and text or choices for the rest', () => {
    expect(dimensionAcceptsType('month', 'date')).toBe(true);
    expect(dimensionAcceptsType('month', 'string')).toBe(false);
    expect(dimensionAcceptsType('location', 'enum')).toBe(true);
    expect(dimensionAcceptsType('location', 'number')).toBe(false);
  });

  it('suggests a dimension from a column name and type', () => {
    expect(suggestDimension('Clinic', 'enum')).toBe('location');
    expect(suggestDimension('dept_name', 'string')).toBe('department');
    expect(suggestDimension('Reporting month', 'date')).toBe('month');
    expect(suggestDimension('Line manager', 'string')).toBe('manager');
    expect(suggestDimension('Employee ID', 'string')).toBe('employee');
    expect(suggestDimension('Units', 'number')).toBeNull();
    expect(suggestDimension('Visits', 'number')).toBeNull();
  });

  it('maps aliases to their canonical spelling', () => {
    const canonical = canonicaliserFrom([{ aliasKey: 'kiambu rd', canonical: 'Kiambu Road' }]);
    expect(canonical('Kiambu Rd.')).toBe('Kiambu Road');
    expect(canonical(' Karen ')).toBe('Karen');
  });
});

describe('dimension links in the registry (F3.3)', () => {
  const defs = [
    { entity: 'ds_visits', key: 'clinic', label: 'Clinic', type: 'enum', allowedValues: [], restricted: false },
    { entity: 'ds_visits', key: 'branch', label: 'Branch', type: 'string', allowedValues: [], restricted: false },
    { entity: 'ds_visits', key: 'visits', label: 'Visits', type: 'number', allowedValues: [], restricted: false },
    { entity: 'ds_staff', key: 'site', label: 'Site', type: 'string', allowedValues: [], restricted: false },
    { entity: 'ds_staff', key: 'clinicians', label: 'Clinicians', type: 'number', allowedValues: [], restricted: false },
    { entity: 'employee', key: 'office', label: 'Office', type: 'string', allowedValues: [], restricted: false },
  ];
  const datasets = [
    { key: 'ds_visits', name: 'Clinic visits', timeColumn: null, grain: 'month' },
    { key: 'ds_staff', name: 'Clinic staffing', timeColumn: null, grain: 'month' },
  ];
  const fields = {
    ...METRIC_FIELDS,
    ...fieldsFromDefinitions(defs, datasets, [
      { dimension: 'location', fieldKey: 'ds_visits.attr.clinic' },
      { dimension: 'location', fieldKey: 'ds_visits.attr.branch' }, // second on one dataset: ignored
      { dimension: 'location', fieldKey: 'ds_staff.attr.site' },
      { dimension: 'month', fieldKey: 'ds_staff.attr.clinicians' }, // wrong type: ignored
      { dimension: 'location', fieldKey: 'employee.attr.office' }, // employees have a built-in location
      { dimension: 'nonsense', fieldKey: 'ds_visits.attr.visits' },
    ]),
  };

  it('applies valid links, one field per dataset and dimension', () => {
    expect(fields['ds_visits.attr.clinic']!.dimension).toBe('location');
    expect(fields['ds_visits.attr.branch']!.dimension).toBeUndefined();
    expect(fields['ds_staff.attr.clinicians']!.dimension).toBeUndefined();
    expect(fields['employee.attr.office']!.dimension).toBeUndefined();
    expect(fields['ds_visits.attr.visits']!.dimension).toBeUndefined();
    expect(dimensionFieldFor('employee', 'location', fields)).toBe('employee.location');
    expect(dimensionFieldFor('ds_staff', 'location', fields)).toBe('ds_staff.attr.site');
  });

  it('does not change the built-in registry', () => {
    expect(METRIC_FIELDS['employee.department']!.dimension).toBe('department');
    expect(METRIC_FIELDS['employee.level']!.dimension).toBeUndefined();
  });

  const ratio: MetricConfig = {
    field: 'ds_visits.attr.visits',
    aggregation: 'ratio',
    measure: 'sum',
    denominator: { field: 'ds_staff.attr.clinicians', aggregation: 'sum', filters: [] },
    filters: [],
    rateFilters: [],
  };

  it('allows a cross-dataset ratio by a dimension both datasets share', () => {
    expect(validateMetricConfig({ ...ratio, dimension: 'location' }, fields).ok).toBe(true);
    const noShared = validateMetricConfig({ ...ratio, dimension: 'department' }, fields);
    expect(noShared.ok).toBe(false);
    if (!noShared.ok) expect(noShared.error).toContain('Clinic visits has no field linked to the shared dimension');
    const byField = validateMetricConfig({ ...ratio, groupBy: 'ds_visits.attr.clinic' }, fields);
    expect(byField.ok).toBe(false);
    if (!byField.ok) expect(byField.error).toContain('only be broken down by a shared dimension');
    expect(validateMetricConfig({ ...ratio, dimension: 'location', groupBy: 'ds_visits.attr.clinic' }, fields).ok).toBe(false);
  });

  it('names the field each dataset joins on', () => {
    const checked = validateMetricConfig({ ...ratio, dimension: 'location' }, fields);
    if (!checked.ok) throw new Error(checked.error);
    expect(describeMetricConfig(checked.config, fields).details).toContainEqual({
      label: 'Broken down by',
      value: 'Location (shared dimension; Clinic visits: Clinic, Clinic staffing: Site)',
    });
  });
});

describe.skipIf(!hasTestDatabase)('shared dimensions against the database (F3.3)', { timeout: 20_000 }, () => {
  let orgId: string;
  let otherId: string;

  async function seedDataset(organisationId: string, key: string, name: string, columns: Array<[string, string]>, rows: Array<Record<string, unknown>>) {
    const dataset = await prisma.dataset.create({ data: { organisationId, key, name, grain: 'month', timeColumn: 'month' } });
    await prisma.fieldDefinition.createMany({
      data: columns.map(([k, type]) => ({ organisationId, entity: key, key: k, label: k[0]!.toUpperCase() + k.slice(1), type })),
    });
    await prisma.datasetRow.createMany({ data: rows.map((attributes) => ({ organisationId, datasetId: dataset.id, attributes: attributes as object })) });
  }

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Clinics')).id;
    otherId = (await createTestOrg(prisma, 'Other')).id;
    await seedDataset(orgId, 'ds_visits', 'Clinic visits', [['month', 'date'], ['clinic', 'enum'], ['visits', 'number']], [
      { month: '2026-01-01', clinic: 'Karen', visits: 100 },
      { month: '2026-02-01', clinic: 'karen ', visits: 80 },
      { month: '2026-01-01', clinic: 'Kiambu Rd', visits: 60 },
      { month: '2026-02-01', clinic: 'Kiambu Road', visits: 30 },
    ]);
    await seedDataset(orgId, 'ds_staff', 'Clinic staffing', [['month', 'date'], ['site', 'string'], ['clinicians', 'number']], [
      { month: '2026-01-01', site: 'Karen', clinicians: 4 },
      { month: '2026-01-01', site: 'Kiambu Road', clinicians: 3 },
    ]);
    // Another organisation with the same keys, links and a conflicting alias.
    await seedDataset(otherId, 'ds_visits', 'Clinic visits', [['month', 'date'], ['clinic', 'enum'], ['visits', 'number']], [
      { month: '2026-01-01', clinic: 'Karen', visits: 9999 },
    ]);
    await prisma.dimensionLink.create({ data: { organisationId: otherId, dimension: 'location', fieldKey: 'ds_visits.attr.clinic' } });
    await prisma.dimensionAlias.create({
      data: { organisationId: otherId, dimension: 'location', alias: 'Karen', aliasKey: 'karen', canonical: 'Kiambu Road' },
    });
  });

  afterAll(async () => {
    for (const id of [orgId, otherId]) if (id) await deleteTestOrg(prisma, id);
  });

  const visitsPerClinician: MetricConfig = {
    field: 'ds_visits.attr.visits',
    aggregation: 'ratio',
    measure: 'sum',
    denominator: { field: 'ds_staff.attr.clinicians', aggregation: 'sum', filters: [] },
    filters: [],
    rateFilters: [],
    dimension: 'location',
  };

  it('links fields, refuses bad links and lists what is left to link', async () => {
    await linkDimensionField(orgId, 'location', 'ds_visits.attr.clinic');
    await linkDimensionField(orgId, 'location', 'ds_staff.attr.site');
    await linkDimensionField(orgId, 'month', 'ds_visits.attr.month');

    await expect(linkDimensionField(orgId, 'location', 'ds_visits.attr.visits')).rejects.toMatchObject({ status: 400 });
    await expect(linkDimensionField(orgId, 'location', 'ds_visits.attr.clinic')).rejects.toMatchObject({ status: 409 });
    await expect(linkDimensionField(orgId, 'location', 'employee.location')).rejects.toBeInstanceOf(DimensionError);
    await expect(linkDimensionField(orgId, 'location', 'ds_nope.attr.x')).rejects.toMatchObject({ status: 404 });

    const settings = await getDimensionSettings(orgId);
    const location = settings.find((d) => d.key === 'location')!;
    expect(location.builtin.map((f) => f.fieldKey)).toEqual(['employee.location']);
    expect(location.links.map((l) => l.fieldKey).sort()).toEqual(['ds_staff.attr.site', 'ds_visits.attr.clinic']);
    expect(settings.find((d) => d.key === 'month')!.eligible.map((f) => f.fieldKey)).toEqual(['ds_staff.attr.month']);
  });

  it('divides visits by clinicians per location, merging spellings through an alias', async () => {
    const before = await executeMetric(orgId, visitsPerClinician);
    // Without the alias "Kiambu Rd" and "Kiambu Road" are two places.
    expect(before.breakdown).toEqual(
      expect.arrayContaining([
        { label: 'Karen', value: 45 },
        { label: 'Kiambu Road', value: 10 },
      ]),
    );

    await addDimensionAlias(orgId, 'location', 'Kiambu Rd', 'Kiambu Road');
    const after = await executeMetric(orgId, visitsPerClinician);
    expect(after.error).toBeUndefined();
    expect(after.value).toBe(38.57);
    expect(after.breakdown).toEqual([
      { label: 'Karen', value: 45 },
      { label: 'Kiambu Road', value: 30 },
    ]);
  });

  it('breaks one dataset down by the month dimension', async () => {
    const result = await executeMetric(orgId, { field: 'ds_visits.attr.visits', aggregation: 'sum', filters: [], rateFilters: [], dimension: 'month' });
    expect(result).toMatchObject({
      breakdownKind: 'time',
      breakdown: [
        { label: '2026-01', value: 160 },
        { label: '2026-02', value: 110 },
      ],
    });
  });

  it('refuses aliases that already match, repeat or chain', async () => {
    await expect(addDimensionAlias(orgId, 'location', 'KAREN.', 'Karen')).rejects.toMatchObject({ status: 400 });
    await expect(addDimensionAlias(orgId, 'location', 'kiambu rd', 'Kiambu')).rejects.toMatchObject({ status: 409 });
    await expect(addDimensionAlias(orgId, 'location', 'KRd', 'Kiambu Rd')).rejects.toMatchObject({ status: 400 });
    await expect(addDimensionAlias(orgId, 'location', 'Kiambu Road', 'KR')).rejects.toMatchObject({ status: 409 });
  });

  it('keeps each organisation’s links and aliases to itself', async () => {
    const theirs = await prisma.dimensionAlias.findFirstOrThrow({ where: { organisationId: otherId } });
    const theirLink = await prisma.dimensionLink.findFirstOrThrow({ where: { organisationId: otherId } });
    await expect(removeDimensionAlias(orgId, theirs.id)).rejects.toMatchObject({ status: 404 });
    await expect(unlinkDimensionField(orgId, theirLink.id)).rejects.toMatchObject({ status: 404 });
    expect(await prisma.dimensionAlias.count({ where: { organisationId: otherId } })).toBe(1);

    // The other organisation's "Karen → Kiambu Road" alias and 9999 visits never reach this one.
    const result = await executeMetric(orgId, visitsPerClinician);
    expect(result.breakdown?.find((b) => b.label === 'Karen')?.value).toBe(45);
    const settings = await getDimensionSettings(orgId);
    expect(settings.find((d) => d.key === 'location')!.aliases.map((a) => a.alias)).toEqual(['Kiambu Rd']);
  });

  it('unlinks and removes, returning what was removed so it can be put back', async () => {
    const alias = await prisma.dimensionAlias.findFirstOrThrow({ where: { organisationId: orgId } });
    expect(await removeDimensionAlias(orgId, alias.id)).toMatchObject({ alias: 'Kiambu Rd', canonical: 'Kiambu Road' });
    const link = await prisma.dimensionLink.findFirstOrThrow({ where: { organisationId: orgId, fieldKey: 'ds_staff.attr.site' } });
    expect(await unlinkDimensionField(orgId, link.id)).toMatchObject({ fieldKey: 'ds_staff.attr.site', dimension: 'location' });
    expect((await executeMetric(orgId, visitsPerClinician)).error).toContain('Clinic staffing has no field linked');
  });
});
