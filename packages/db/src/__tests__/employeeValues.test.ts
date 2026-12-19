import { describe, expect, it } from 'vitest';
import { readEmployeeValues, toEmployeeStatus, toEmploymentType, withUnreadValues } from '../employeeValues';

describe('reading employment type and status', () => {
  it.each([
    ['FULL_TIME', ['Full-time', 'FULL TIME', 'full_time', 'Fulltime', ' ft ', 'FTE', 'Permanent', 'Full-Time Regular']],
    ['PART_TIME', ['Part-time', 'part time', 'PT', 'Part–time']],
    ['CONTRACTOR', ['Contract', 'Contractor', 'Independent contractor', 'Freelance', 'consultant']],
    ['INTERN', ['Intern', 'Internship', 'Summer intern', 'Trainee']],
    [null, ['', '  ', 'Zero hours', 'Internal', 'International', 'Permanent contract', 'Not full-time', 'Temp']],
  ] as const)('%s', (type, values) => {
    for (const v of values) expect([v, toEmploymentType(v)]).toEqual([v, type]);
  });

  it.each([
    ['ACTIVE', ['Active', 'CURRENT']],
    ['INACTIVE', ['Inactive', 'terminated', 'Resigned', 'Leaver', 'Former employee']],
    ['ON_LEAVE', ['On leave', 'on_leave', 'Leave', 'Maternity leave', 'Long-term sick leave', 'ON-LEAVE']],
    [null, ['', 'Seconded', 'Not active', 'Returned from leave', 'Leave ended']],
  ] as const)('%s', (status, values) => {
    for (const v of values) expect([v, toEmployeeStatus(v)]).toEqual([v, status]);
  });

  it('keeps only what it could not read', () => {
    expect(readEmployeeValues({ employmentType: 'FT', status: null })).toEqual({ employmentType: 'FULL_TIME', status: null, unread: {} });
    expect(readEmployeeValues({ employmentType: ' Zero hours ', status: 'Active' }).unread).toEqual({ employmentType: 'Zero hours' });
  });

  it('replaces unread values without touching other metadata', () => {
    expect(withUnreadValues(null, {})).toBeUndefined();
    const kept = withUnreadValues({ jobHistory: [1] }, { status: 'Seconded' });
    expect(kept).toEqual({ jobHistory: [1], unreadValues: { status: 'Seconded' } });
    expect(withUnreadValues(kept, { status: 'Seconded' })).toBeUndefined();
    expect(withUnreadValues(kept, {})).toEqual({ jobHistory: [1] });
  });
});
