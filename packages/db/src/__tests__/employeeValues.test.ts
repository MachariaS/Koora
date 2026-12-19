import { describe, expect, it } from 'vitest';
import { managerFinder } from '../managers';
import { meaningsFrom, readEmployeeValues, toEmployeeStatus, toEmploymentType, withUnreadValues } from '../employeeValues';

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

  it('uses the organisation\u2019s own meanings, keeps the original value, and never overrides what Koora knows', () => {
    const meanings = meaningsFrom([
      { dimension: 'employmentType', aliasKey: 'zero hours', canonical: 'PART_TIME' },
      { dimension: 'employmentType', aliasKey: 'intern', canonical: 'FULL_TIME' },
      { dimension: 'status', aliasKey: 'seconded', canonical: 'NOT_A_STATUS' },
    ]);
    expect(readEmployeeValues({ employmentType: 'Zero-Hours', status: 'Seconded' }, meanings)).toEqual({
      employmentType: 'PART_TIME', status: null, unread: { employmentType: 'Zero-Hours', status: 'Seconded' },
    });
    expect(readEmployeeValues({ employmentType: 'Intern' }, meanings).employmentType).toBe('INTERN');
    expect(readEmployeeValues({ employmentType: '–', status: '-' }).unread).toEqual({});
  });

  it('finds a manager by ID, email or name, but not a name two people share', () => {
    const find = managerFinder([
      { id: 'a', externalId: 'E1', email: 'amina@x.test', fullName: 'Amina Otieno' },
      { id: 'b', externalId: null, email: null, fullName: 'Sam Lee' },
      { id: 'c', externalId: null, email: null, fullName: 'sam  lee' },
    ]);
    expect(['e1', 'AMINA@x.test', 'amina  otieno', 'Sam Lee', 'Nobody'].map(find)).toEqual(['a', 'a', 'a', null, null]);
  });

  it('replaces unread values without touching other metadata', () => {
    expect(withUnreadValues(null, {})).toBeUndefined();
    const kept = withUnreadValues({ jobHistory: [1] }, { status: 'Seconded' });
    expect(kept).toEqual({ jobHistory: [1], unreadValues: { status: 'Seconded' } });
    expect(withUnreadValues(kept, { status: 'Seconded' })).toBeUndefined();
    expect(withUnreadValues(kept, {})).toEqual({ jobHistory: [1] });
  });
});
