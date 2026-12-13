import { describe, expect, it } from 'vitest';
import { METRIC_FIELDS, describeMetricConfig, fieldsFromDefinitions, modelLabelFor, validateMetricConfig } from '..';

describe('dataset fields in the registry (F3.2)', () => {
  const fields = {
    ...METRIC_FIELDS,
    ...fieldsFromDefinitions(
      [
        { entity: 'ds_visits', key: 'month', label: 'Month', type: 'date', allowedValues: [], restricted: false },
        { entity: 'ds_visits', key: 'clinic', label: 'Clinic', type: 'enum', allowedValues: ['Karen', 'Westlands'], restricted: false },
        { entity: 'ds_visits', key: 'visits', label: 'Visits', type: 'number', allowedValues: [], restricted: false },
        { entity: 'ds_gone', key: 'x', label: 'X', type: 'number', allowedValues: [], restricted: false },
      ],
      [{ key: 'ds_visits', name: 'Clinic visits', timeColumn: 'month', grain: 'month' }],
    ),
  };

  it('adds a row count and a field per column, named after the dataset', () => {
    expect(fields['ds_visits.count']).toMatchObject({ label: 'Clinic visits rows', model: 'ds_visits', aggregations: ['count', 'rate'], modelLabel: 'Clinic visits' });
    expect(fields['ds_visits.attr.visits']).toMatchObject({ type: 'number', aggregations: ['sum', 'average', 'min', 'max'] });
    expect(fields['ds_visits.attr.clinic']).toMatchObject({ groupable: true });
    expect(modelLabelFor('ds_visits', fields)).toBe('Clinic visits');
    expect(modelLabelFor('employee', fields)).toBe('Employees');
  });

  it('makes the time column groupable by its grain', () => {
    expect(fields['ds_visits.attr.month']).toMatchObject({ type: 'date', groupable: true, grain: 'month' });
    expect(validateMetricConfig({ field: 'ds_visits.attr.visits', aggregation: 'sum', groupBy: 'ds_visits.attr.month' }, fields).ok).toBe(true);
  });

  it('drops columns of a dataset that no longer exists', () => {
    expect(fields['ds_gone.attr.x']).toBeUndefined();
    expect(validateMetricConfig({ field: 'ds_gone.attr.x', aggregation: 'sum' }, fields).ok).toBe(false);
  });

  it('describes a dataset metric in plain words', () => {
    const checked = validateMetricConfig({ field: 'ds_visits.attr.visits', aggregation: 'sum', groupBy: 'ds_visits.attr.clinic' }, fields);
    if (!checked.ok) throw new Error(checked.error);
    expect(describeMetricConfig(checked.config, fields).formula).toContain('visits');
  });
});
