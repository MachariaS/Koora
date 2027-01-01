import { describe, expect, it } from 'vitest';
import { comparePeriods, guessRoles, OTHER_PURPOSE, personalColumns, purposeOf, recognisePurpose, usualLowRating, type PurposeColumn } from '../purpose';

/** "Employee ID" is text unless a type follows it, as in "Rating:number". */
const columns = (...labels: string[]): PurposeColumn[] =>
  labels.map((l) => {
    const [label, type = 'string'] = l.split(':') as [string, string?];
    return { key: label.toLowerCase().replace(/[^a-z0-9]+/g, '_'), label, type };
  });
const recognise = (name: string, ...labels: string[]) => {
  const found = recognisePurpose(name, columns(...labels));
  return found && [found.purpose, found.columns];
};

describe('recognising what a dataset holds (F5)', () => {
  // The headers of the sample workbook's tabs.
  const REVIEWS = ['Review ID', 'Employee ID', 'Cycle:enum', 'Review Date:date', 'Rating:number', 'Rating Label:enum', 'Reviewer ID'];
  const PAY = ['Comp ID', 'Employee ID', 'Effective Date:date', 'Amount:number', 'Currency:enum', 'Frequency:enum', 'Change Reason:enum'];
  const LEAVE = ['Request ID', 'Employee ID', 'Leave Type:enum', 'Start Date:date', 'End Date:date', 'Days:number', 'Status:enum'];

  it('knows the sample workbook’s three tabs, whatever order their columns are in', () => {
    const reviews = ['performance', { person: 'employee_id', rating: 'rating', period: 'cycle', date: 'review_date' }];
    const pay = ['pay', { person: 'employee_id', amount: 'amount', currency: 'currency', frequency: 'frequency', date: 'effective_date' }];
    const leave = ['leave', { person: 'employee_id', days: 'days', date: 'start_date', type: 'leave_type', status: 'status' }];
    expect(recognise('Performance reviews', ...REVIEWS)).toEqual(reviews);
    expect(recognise('Performance reviews', ...[...REVIEWS].reverse())).toEqual(reviews);
    expect(recognise('Compensation', ...PAY)).toEqual(pay);
    expect(recognise('Compensation', ...[...PAY].reverse())).toEqual(pay);
    expect(recognise('Time off', ...LEAVE)).toEqual(leave);
    expect(recognise('Time off', ...[...LEAVE].reverse())).toEqual(leave);
  });

  it('knows other systems’ headers', () => {
    expect(recognise('Export', 'staffNo', 'appraisalPeriod', 'overallScore:number', 'self_score:number', 'managerName')).toEqual([
      'performance',
      { person: 'staffno', period: 'appraisalperiod', rating: 'overallscore' },
    ]);
    expect(recognise('Sheet1', 'Email', 'Annual Salary:number', 'Bonus:number', 'Ccy', 'From:date')).toEqual([
      'pay',
      { person: 'email', amount: 'annual_salary', currency: 'ccy', date: 'from' },
    ]);
    expect(recognise('Absences 2026', 'Staff name', 'Reason', 'First day:date', 'Days absent:number', 'Approved by')).toEqual([
      'leave',
      { person: 'staff_name', type: 'reason', date: 'first_day', days: 'days_absent' },
    ]);
  });

  it('leaves alone what only looks alike', () => {
    expect(recognise('Interviews', 'Interview ID', 'Application ID', 'Interviewer ID', 'Interview Date:date', 'Score:number', 'Outcome:enum')).toBeNull();
    expect(recognise('Sheet1', 'Candidate name', 'Interviewer', 'Rating:number')).toBeNull();
    expect(recognise('Engagement survey', 'Employee ID', 'Survey Date:date', 'Score:number')).toBeNull();
    expect(recognise('Training', 'Employee ID', 'Course', 'Completed Date:date', 'Score:number')).toBeNull();
    expect(recognise('Expenses', 'Employee ID', 'Amount:number', 'Currency:enum', 'Date:date')).toBeNull();
    // An amount with nothing to say it is pay.
    expect(recognise('Sheet1', 'Employee ID', 'Amount:number', 'Currency:enum', 'Date:date')).toBeNull();
    expect(recognise('Leave balances', 'Employee ID', 'Leave Type:enum', 'Days:number', 'As of date:date')).toBeNull();
    // Nobody to count, so there is no way to tell how many people a figure covers.
    expect(recognise('Average salary by clinic', 'Clinic', 'Number of staff:number', 'Average salary:number')).toBeNull();
  });

  it('never gives one column two parts', () => {
    const roles = guessRoles('leave', columns('Employee', 'Start date:date', 'Days:number', 'Status:enum'));
    expect(new Set(Object.values(roles)).size).toBe(Object.values(roles).length);
  });
});

describe('what a person confirmed', () => {
  const cols = columns('Employee ID', 'Rating:number', 'Cycle', 'Potential:number', 'Rating label:enum', 'Comments');

  it('beats the guess, and a dataset set aside stays set aside', () => {
    expect(purposeOf({ name: 'Performance reviews' }, cols)).toMatchObject({ purpose: 'performance', confirmed: false });
    expect(purposeOf({ name: 'Performance reviews', purpose: OTHER_PURPOSE }, cols)).toBeNull();
    const saved = { columns: { person: 'employee_id', rating: 'potential', period: 'gone' }, low: 3 };
    expect(purposeOf({ name: 'x', purpose: 'performance', roles: saved }, cols)).toEqual({
      purpose: 'performance',
      roles: { columns: { person: 'employee_id', rating: 'potential' }, low: 3 },
      confirmed: true,
    });
    // Without the column it measures there is nothing to show.
    expect(purposeOf({ name: 'x', purpose: 'performance', roles: { columns: { person: 'employee_id', rating: 'gone' } } }, cols)).toBeNull();
    expect(purposeOf({ name: 'x', purpose: 'performance', roles: null }, cols)).toBeNull();
  });

  it('treats every rating and every sum of money as personal', () => {
    expect(personalColumns('performance', { person: 'employee_id', rating: 'rating', period: 'cycle' }, cols)).toEqual(['rating', 'potential', 'rating_label']);
    const pay = columns('Employee ID:number', 'Base:number', 'Bonus:number', 'Currency:enum', 'From:date');
    expect(personalColumns('pay', { person: 'employee_id', amount: 'base' }, pay)).toEqual(['base', 'bonus']);
    expect(personalColumns('leave', { person: 'employee_id', days: 'base' }, pay)).toEqual([]);
  });
});

describe('review periods and ratings', () => {
  it('puts periods in order however they are written', () => {
    const sorted = (...names: string[]) => [...names].sort(comparePeriods);
    expect(sorted('2026 H1', '2024 H2', '2025 H1', '2024 H1')).toEqual(['2024 H1', '2024 H2', '2025 H1', '2026 H1']);
    expect(sorted('H1 2026', 'H2 2025', 'H1 2025')).toEqual(['H1 2025', 'H2 2025', 'H1 2026']);
    expect(sorted('Year-end 2025', 'Mid-year 2026', 'Mid-year 2025')).toEqual(['Mid-year 2025', 'Year-end 2025', 'Mid-year 2026']);
    expect(sorted('Mar 2026', 'Q4 2025', '2025', 'January 2026')).toEqual(['2025', 'Q4 2025', 'January 2026', 'Mar 2026']);
    expect(sorted('FY26', 'FY25', 'FY 24')).toEqual(['FY 24', 'FY25', 'FY26']);
    expect(sorted('2026-10', '2026-02', '2025-Q3', '2025-Q1')).toEqual(['2025-Q1', '2025-Q3', '2026-02', '2026-10']);
    expect(sorted('Cycle 10', 'Cycle 9')).toEqual(['Cycle 9', 'Cycle 10']);
  });

  it('suggests where low ratings end', () => {
    expect([3, 4, 5, 4.5, 10, 100, 250].map(usualLowRating)).toEqual([1, 1, 2, 2, 4, 40, 100]);
  });
});
