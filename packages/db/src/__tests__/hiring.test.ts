import { describe, expect, it } from 'vitest';
import { applicationStatusOf, hiringDate, jobStatusOf, missingHiringFields, offerStatusOf, suggestHiringColumns, suggestHiringKind } from '../hiring';

describe('hiring imports (K3)', () => {
  it('suggests a type from headers it has not seen before', () => {
    expect(suggestHiringKind(['Requisition ID', 'Position Title', 'Openings', 'State'])).toBe('jobs');
    expect(suggestHiringKind(['Application ID', 'Requisition ID', 'Stage'])).toBe('applications');
    expect(suggestHiringKind(['Offer ID', 'Application ID', 'Status', 'Sent Date'])).toBe('offers');
    expect(suggestHiringKind(['Employee ID', 'Department', 'Salary'])).toBeNull();
  });

  it('gives each column to one field at most', () => {
    const columns = suggestHiringColumns('offers', ['Offer ID', 'Application ID', 'Status', 'Sent Date']);
    expect(new Set(Object.values(columns)).size).toBe(Object.values(columns).length);
    expect(missingHiringFields({ kind: 'offers', columns })).toEqual([]);
    expect(missingHiringFields({ kind: 'offers', columns: { externalId: 'Offer ID' } }).map((f) => f.key)).toEqual(['application', 'status', 'sentAt']);
    expect(missingHiringFields({ kind: 'offers', columns }, ['Offer ID']).map((f) => f.key)).toEqual(['application', 'status', 'sentAt']);
  });

  it('reads statuses by meaning, and refuses ones it cannot place', () => {
    expect(jobStatusOf('Filled', true)).toBe('FILLED');
    expect(jobStatusOf('On hold', false)).toBe('ON_HOLD');
    expect(jobStatusOf('Cancelled', true)).toBe('CLOSED');
    expect(jobStatusOf(undefined, true)).toBe('FILLED');
    expect(jobStatusOf(undefined, false)).toBe('OPEN');
    expect(() => jobStatusOf('Purple', false)).toThrow(/not one Koora knows/);

    expect(applicationStatusOf('Rejected', 'Interview')).toBe('REJECTED');
    expect(applicationStatusOf(undefined, 'Hired')).toBe('HIRED');
    expect(applicationStatusOf('In progress', 'Screen')).toBe('ACTIVE');

    expect(offerStatusOf('Accepted')).toBe('ACCEPTED');
    expect(offerStatusOf('Declined')).toBe('DECLINED');
    expect(offerStatusOf('Expired')).toBe('EXPIRED');
    expect(offerStatusOf('Sent')).toBe('PENDING');
    expect(() => offerStatusOf('')).toThrow(/no status/);
  });

  it('reads dates as sheets write them', () => {
    expect(hiringDate('2026-03-08')?.toISOString()).toBe('2026-03-08T00:00:00.000Z');
    expect(hiringDate(46089)?.toISOString()).toBe('2026-03-08T00:00:00.000Z');
    expect(hiringDate('')).toBeUndefined();
    expect(hiringDate('not a date')).toBeUndefined();
  });
});
