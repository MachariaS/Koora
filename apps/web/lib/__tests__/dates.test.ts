import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatDay } from '../dates';

// One moment: 14 Dec 2026, 21:30 UTC, which is 00:30 on 15 Dec in Nairobi (K17).
const AT = '2026-12-14T21:30:00Z';
const NAIROBI = { timeZone: 'Africa/Nairobi' };

describe('dates in the organisation format (K17)', () => {
  it("uses the organisation's date order", () => {
    expect(formatDate(AT, { dateFormat: 'DMY', ...NAIROBI })).toBe('15/12/2026');
    expect(formatDate(AT, { dateFormat: 'MDY', ...NAIROBI })).toBe('12/15/2026');
    expect(formatDate(AT, { dateFormat: 'YMD', ...NAIROBI })).toBe('2026-12-15');
    expect(formatDate(AT, { dateFormat: 'DMY', ...NAIROBI }, 'medium')).toBe('15 Dec 2026');
    expect(formatDate(AT, { dateFormat: 'MDY', ...NAIROBI }, 'long')).toBe('December 15, 2026');
  });

  it("shows times in the organisation's time zone, not UTC or the browser's", () => {
    expect(formatDateTime(AT, { dateFormat: 'DMY', ...NAIROBI })).toBe('15/12/2026, 00:30');
    expect(formatDateTime(AT, { dateFormat: 'DMY', timeZone: 'Europe/London' }, 'medium')).toBe('14 Dec 2026, 21:30');
  });

  it('never moves a calendar date such as a start date', () => {
    expect(formatDay('2026-03-01T00:00:00Z', { dateFormat: 'DMY', timeZone: 'America/New_York' })).toBe('01/03/2026');
  });

  it('copes with a bad time zone or date', () => {
    expect(formatDate(AT, { dateFormat: 'DMY', timeZone: 'Not/AZone' })).toBe('15/12/2026');
    expect(formatDate('not a date')).toBe('—');
  });
});
