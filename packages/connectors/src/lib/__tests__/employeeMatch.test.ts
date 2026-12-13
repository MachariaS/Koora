import { describe, expect, it } from 'vitest';
import { EmployeeMatcher } from '@koora/db/src/employeeMatch';

const people = [
  { id: 'p1', externalId: 'EMP-1', email: 'amina@example.com', fullName: 'Amina Otieno' },
  { id: 'p2', externalId: null, email: 'Brian@Example.com', fullName: 'Brian Kamau' },
  { id: 'p3', externalId: null, email: null, fullName: 'Chao Wei' },
  { id: 'p4', externalId: null, email: null, fullName: 'Chao Wei' },
];

describe('EmployeeMatcher', () => {
  it('matches by external ID first, then email in any case, then full name', () => {
    const m = new EmployeeMatcher(people);
    expect(m.match({ externalId: 'EMP-1', email: 'someone@else.com', fullName: 'Renamed' })).toBe('p1');
    expect(m.match({ email: ' brian@example.COM ', fullName: 'Brian K.' })).toBe('p2');
    expect(m.match({ fullName: 'chao wei' })).toBe('p3');
  });

  it('matches each person once, so duplicate names map to distinct people and then to new ones', () => {
    const m = new EmployeeMatcher(people);
    expect(m.match({ fullName: 'Chao Wei' })).toBe('p3');
    expect(m.match({ fullName: 'Chao Wei' })).toBe('p4');
    expect(m.match({ fullName: 'Chao Wei' })).toBeNull();
  });

  it('never gives a person with one ID to a row with another', () => {
    const m = new EmployeeMatcher(people);
    expect(m.match({ externalId: 'EMP-9', email: 'amina@example.com', fullName: 'Amina Otieno' })).toBeNull();
    // A person without an ID can gain one.
    expect(m.match({ externalId: 'EMP-2', email: 'brian@example.com' })).toBe('p2');
  });

  it('sends a record listed twice to the same person, including one created this run', () => {
    const m = new EmployeeMatcher(people);
    expect(m.match({ externalId: 'EMP-1' })).toBe('p1');
    expect(m.match({ externalId: 'EMP-1', fullName: 'Amina O.' })).toBe('p1');
    expect(m.match({ externalId: 'EMP-5', fullName: 'Dana Lee' })).toBeNull();
    m.created('p5', 'EMP-5');
    expect(m.match({ externalId: 'EMP-5', fullName: 'Dana Lee' })).toBe('p5');
    // A person who gains an ID by email is found by it later in the run.
    expect(m.match({ externalId: 'EMP-2', email: 'brian@example.com' })).toBe('p2');
    expect(m.match({ externalId: 'EMP-2' })).toBe('p2');
  });

  it('returns null for an unknown row and for empty keys', () => {
    const m = new EmployeeMatcher(people);
    expect(m.match({ fullName: 'Dana Lee' })).toBeNull();
    expect(m.match({ externalId: ' ', email: '', fullName: '' })).toBeNull();
  });
});
