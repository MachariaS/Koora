import { describe, expect, it, vi } from 'vitest';

vi.mock('@koora/db', () => ({ prisma: {} }));
vi.mock('@koora/connectors', () => ({ decryptCredentials: vi.fn(), isTableKind: vi.fn() }));

import { looksLikePeopleHeaders } from '../sheetSources';

/** The tabs of a typical HR workbook: one holds employees, the rest point at them by ID. */
const TABS: Record<string, string> = {
  Employees: 'Employee ID,Full Name,Email,Department,Job Title,Level,Employment Type,Status,Start Date,End Date,Location,Manager ID',
  Departments: 'Department ID,Department,Head Employee ID,Parent Department ID',
  Locations: 'Location ID,Location,City,Country Code,Remote',
  'Employment Events': 'Event ID,Employee ID,Event Type,Effective Date,From,To,Reason',
  Compensation: 'Comp ID,Employee ID,Effective Date,Amount,Currency,Frequency,Change Reason',
  'Time Off': 'Request ID,Employee ID,Leave Type,Start Date,End Date,Days,Status',
  'Performance Reviews': 'Review ID,Employee ID,Cycle,Review Date,Rating,Rating Label,Reviewer ID',
  Jobs: 'Job ID,Job Title,Department,Location,Level,Employment Type,Headcount,Status,Pipeline,Opened Date,Closed Date,Recruiter ID,Hiring Manager ID',
  'Pipeline Stages': 'Pipeline,Stage,Stage Order,Stage Kind',
  Candidates: 'Candidate ID,Full Name,Email,Phone,Location,Created Date',
  Applications: 'Application ID,Candidate ID,Job ID,Source,Applied Date,Current Stage,Status,Rejection Reason,Last Activity Date',
  'Stage History': 'Move ID,Application ID,From Stage,To Stage,Moved Date',
  Interviews: 'Interview ID,Application ID,Stage,Interview Date,Interviewer IDs,Recommendation',
  Offers: 'Offer ID,Application ID,Job ID,Candidate ID,Monthly Salary,Currency,Sent Date,Status,Response Date,Decline Reason,Start Date,Employee ID',
};

describe('looksLikePeopleHeaders', () => {
  it('picks only the employees out of an HR workbook', () => {
    const people = Object.entries(TABS).filter(([, headers]) => looksLikePeopleHeaders(headers.split(',')));
    expect(people.map(([title]) => title)).toEqual(['Employees']);
  });
});
