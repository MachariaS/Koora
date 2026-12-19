import { describe, expect, it } from 'vitest';
import { CLIENT_METRIC_FIELDS } from '../widgets/metricFieldOptions';
import { axisKind, bestZone, settleBreakdowns, zoneProblem, type ZoneState } from '../widgets/fieldZones';

const fields = {
  ...CLIENT_METRIC_FIELDS,
  'employee.department': { ...CLIENT_METRIC_FIELDS['employee.department']!, dimension: 'department' as const },
};
const state = (patch: Partial<ZoneState> = {}): ZoneState => ({ fields, field: 'employee.count', rows: '', columns: '', crossDataset: false, ...patch });

describe('field panel zones', () => {
  it('puts a clicked field in the first breakdown, then the second', () => {
    expect(bestZone('employee.location', state())).toBe('rows');
    expect(bestZone('employee.level', state({ rows: 'employee.location' }))).toBe('columns');
    expect(bestZone('employee.location', state({ rows: 'employee.location' }))).toBeUndefined();
  });

  it('takes a date as a breakdown, but only once', () => {
    const byStart = state({ rows: 'employee.startDate' });
    expect(zoneProblem('rows', 'employee.startDate', state())).toBeUndefined();
    expect(axisKind('employee.startDate', byStart)).toBe('time');
    expect(axisKind('dim:month', state())).toBe('time');
    expect(zoneProblem('columns', 'employee.endDate', byStart)).toMatch(/by date/);
  });

  it('refuses what the server would refuse', () => {
    expect(zoneProblem('columns', 'employee.level', state())).toMatch(/first breakdown first/);
    expect(zoneProblem('columns', 'employee.department', state({ rows: 'dim:department' }))).toMatch(/Already/);
    expect(zoneProblem('rows', 'offer.status', state())).toMatch(/another dataset/);
    expect(zoneProblem('rows', 'employee.count', state())).toBeDefined();
    expect(zoneProblem('rows', 'employee.level', state({ crossDataset: true }))).toMatch(/shared dimension/);
    expect(zoneProblem('values', 'employee.startDate', state())).toBeDefined();
    expect(zoneProblem('period', 'employee.startDate', state({ field: 'employee.headcount' }))).toMatch(/as of today/);
  });

  it('moves the second breakdown up when the first goes, and drops it when it no longer fits', () => {
    expect(settleBreakdowns('', 'employee.level', state())).toEqual({ rows: 'employee.level', columns: '' });
    expect(settleBreakdowns('employee.level', 'employee.level', state())).toEqual({ rows: 'employee.level', columns: '' });
    expect(settleBreakdowns('employee.location', 'employee.level', state())).toEqual({ rows: 'employee.location', columns: 'employee.level' });
  });
});
