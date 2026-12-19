import { describe, expect, it } from 'vitest';
import { incompletePeriods } from '../metrics';

const now = new Date('2026-12-19T10:00:00Z');
const months = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
const range = (start: string, end: string) => ({ start: new Date(start), end: new Date(end) });

describe('incomplete periods', () => {
  it('are the current one and any after it', () => {
    expect(incompletePeriods(months, 'month', null, now)).toEqual(['2026-12', '2027-01']);
    expect(incompletePeriods(['2026-Q3', '2026-Q4'], 'quarter', null, now)).toEqual(['2026-Q4']);
    expect(incompletePeriods(['2026-12-07', '2026-12-14'], 'week', null, now)).toEqual(['2026-12-14']);
    expect(incompletePeriods(['2025', '2026'], 'year', null, now)).toEqual(['2026']);
  });

  it('include those the dates cut short', () => {
    expect(incompletePeriods(months.slice(0, 3), 'month', range('2026-09-15', '2026-11-10'), now)).toEqual(['2026-09', '2026-11']);
    expect(incompletePeriods(months.slice(0, 3), 'month', range('2026-09-01', '2026-11-30'), now)).toEqual([]);
  });
});
