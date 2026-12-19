import { describe, expect, it } from 'vitest';
import {
  analyticsParams,
  describeFilters,
  fieldFiltersFromQuery,
  filterSelection,
  filtersFromQuery,
  filtersToQuery,
  filterValueLabel,
  toggleFilter,
  withFilter,
  type FilterValues,
} from '../widgets/query';
import { partFilterKey, seriesFilterKey, withAllParts } from '../widgets/parts';

const BASE: FilterValues = { preset: 'custom', from: '2026-01-01', to: '2026-06-30', departments: [], months: 6 };
const LOCATION = 'employee.location';
const FILTERED: FilterValues = { ...BASE, filters: [{ field: LOCATION, values: ['Nairobi', 'Lagos: HQ'] }] };

describe('filters on any field', () => {
  it('survive a trip through the URL, colons included', () => {
    const q = filtersToQuery(FILTERED);
    expect(q.getAll('filter')).toEqual(['employee.location:Nairobi', 'employee.location:Lagos: HQ']);
    expect(filtersFromQuery({ ...Object.fromEntries(q), filter: q.getAll('filter') })).toEqual(FILTERED);
  });

  it('drops malformed query values and keeps to the limits', () => {
    expect(fieldFiltersFromQuery(['nocolon', ':value', 'field:', 'a:1', 'a:1'])).toEqual([{ field: 'a', values: ['1'] }]);
    expect(fieldFiltersFromQuery(Array.from({ length: 12 }, (_, i) => `f${i}:x`))).toHaveLength(10);
    expect(fieldFiltersFromQuery(Array.from({ length: 60 }, (_, i) => `f:${i}`))[0]!.values).toHaveLength(50);
  });

  it('reach every widget except a card that ignores the dashboard', () => {
    expect(analyticsParams('kpi-headcount', {}, FILTERED)!.getAll('filter')).toHaveLength(2);
    expect(analyticsParams('kpi-hires', { dateRange: '30d' }, FILTERED)!.getAll('filter')).toHaveLength(2);
    expect(analyticsParams('custom-card', { ignoreFilters: true }, FILTERED)!.has('filter')).toBe(false);
  });

  it('are described by name, and never when the reader may not see the field', () => {
    expect(describeFilters(FILTERED, { [LOCATION]: 'Location' })).toContain('Location: Nairobi, Lagos: HQ');
    expect(describeFilters(FILTERED)).not.toContain('Nairobi');
    expect(filterValueLabel('FULL_TIME')).toBe('Full time');
    expect(filterValueLabel('CONTRACTOR')).toBe('Contractor');
    expect(filterValueLabel('HR')).toBe('HR');
  });
});

describe('clicking a chart', () => {
  it('filters to one part, and clears on the second click', () => {
    const one = toggleFilter(BASE, LOCATION, 'Nairobi');
    expect(filterSelection(one, LOCATION)).toEqual(['Nairobi']);
    expect(filterSelection(toggleFilter(one, LOCATION, 'Lagos'), LOCATION)).toEqual(['Lagos']);
    expect(toggleFilter(one, LOCATION, 'Nairobi')).toEqual(BASE);
  });

  it('adds and removes parts while Ctrl or Cmd is held', () => {
    const two = toggleFilter(toggleFilter(BASE, 'department', 'Sales'), 'department', 'Ops', true);
    expect(two.departments).toEqual(['Sales', 'Ops']);
    expect(toggleFilter(two, 'department', 'Sales', true).departments).toEqual(['Ops']);
    expect(toggleFilter(two, 'department', 'Sales').departments).toEqual(['Sales']);
  });

  it('keeps the other filters', () => {
    const next = withFilter({ ...FILTERED, departments: ['Sales'] }, 'employee.level', ['L3']);
    expect(next.filters).toEqual([...FILTERED.filters!, { field: 'employee.level', values: ['L3'] }]);
    expect(next.departments).toEqual(['Sales']);
    expect('filters' in withFilter(FILTERED, LOCATION, [])).toBe(false);
  });

  it('knows which filter each chart sets', () => {
    expect(partFilterKey('chart-department-breakdown', {}, null)).toBe('department');
    expect(partFilterKey('chart-workforce-mix', { breakdownBy: 'level' }, null)).toBe('employee.level');
    expect(partFilterKey('custom-card', {}, { filterKey: LOCATION })).toBe(LOCATION);
    expect(partFilterKey('custom-card', {}, null)).toBeNull();
    expect(partFilterKey('chart-headcount-trend', {}, null)).toBeNull();
  });

  it('keeps every bar on screen, with the card’s number still the filtered one', () => {
    const all = { value: 9, breakdown: [{ label: 'Nairobi', value: 6 }, { label: 'Lagos', value: 3 }] };
    const filtered = { value: 3, breakdown: [{ label: 'Lagos', value: 3 }] };
    expect(withAllParts('custom-card', {}, filtered, all, ['Lagos'])).toMatchObject({ value: 3, breakdown: all.breakdown });
    // A chosen part that is not drawn would leave every bar faded: show the filtered answer instead.
    expect(withAllParts('custom-card', {}, filtered, all, ['Kampala'])).toBe(filtered);
    expect(withAllParts('custom-card', {}, filtered, undefined, ['Lagos'])).toBe(filtered);
    const depts = Array.from({ length: 12 }, (_, i) => ({ department: `D${i}`, count: 20 - i }));
    expect(withAllParts('chart-department-breakdown', {}, [depts[0]], depts, ['D0'])).toBe(depts);
    expect(withAllParts('chart-department-breakdown', {}, [depts[11]], depts, ['D11'])).toEqual([depts[11]]);
  });
});

describe('cards with a second breakdown', () => {
  const split = { columns: [{ label: 'FULL_TIME', value: 5 }, { label: 'INTERN', value: 2 }], cells: [], total: 7, filterKey: 'employee.employmentType' };
  const all = { value: 7, breakdown: [{ label: 'Sales', value: 4 }, { label: 'Legal', value: 3 }], filterKey: 'department', split };
  const filtered = { ...all, value: 2, breakdown: [{ label: 'Sales', value: 2 }], split: { ...split, columns: [split.columns[1]], total: 2 } };

  it('can filter by the colour, when the second breakdown allows it', () => {
    expect(seriesFilterKey('custom-card', all)).toBe('employee.employmentType');
    expect(seriesFilterKey('custom-card', { ...all, split: { ...split, filterKey: undefined } })).toBeNull();
    expect(seriesFilterKey('custom-card', { value: 1 })).toBeNull();
  });

  it('keep every colour on screen after one is chosen, with the filtered number', () => {
    const merged = withAllParts('custom-card', { visual: { chart: 'stacked' } }, filtered, all, [], ['INTERN']) as typeof all;
    expect(merged.value).toBe(2);
    expect(merged.split.columns).toHaveLength(2);
    expect(merged.breakdown).toHaveLength(2);
  });

  it('show a pivot table as filtered, so its totals add up', () => {
    expect(withAllParts('custom-card', { visual: { chart: 'pivot' } }, filtered, all, [], ['INTERN'])).toEqual(filtered);
  });
});
