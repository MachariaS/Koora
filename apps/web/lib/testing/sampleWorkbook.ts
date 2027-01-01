// Made-up rows in the shape of the Koora Sample workbook: the same 14 tabs and
// the same number of rows in each ("Numbers to test against", docs/fix-report.md).

type Row = Record<string, string | number | null>;

const pad = (n: number, width = 4) => String(n).padStart(width, '0');
const day = (n: number) => new Date(Date.UTC(2024, 0, 1 + (n % 900))).toISOString().slice(0, 10);
const rows = (n: number, make: (i: number) => Row) => Array.from({ length: n }, (_, i) => make(i));

const DEPARTMENTS = ['Finance', 'Engineering', 'Marketing', 'Operations', 'People', 'Sales', 'Product', 'Support'];
const LOCATIONS = ['Nairobi', 'Mombasa', 'Kisumu', 'Nakuru', 'Eldoret', 'Kampala', 'Kigali', 'Remote'];
const STAGES = ['Applied', 'Screen', 'Assessment', 'Interview', 'Panel', 'Offer', 'Hired'];
const employee = (i: number) => `EMP-${pad(i % 60)}`;
const application = (i: number) => `APP-${pad(i % 874)}`;

export const SAMPLE_ROWS = {
  Employees: 60, Departments: 8, Locations: 8, 'Employment Events': 113, Compensation: 266, 'Time Off': 140, 'Performance Reviews': 191,
  Jobs: 22, 'Pipeline Stages': 12, Candidates: 812, Applications: 874, 'Stage History': 591, Interviews: 149, Offers: 25,
} as const;
export type SampleTab = keyof typeof SAMPLE_ROWS;

/** In the order the workbook has them, which is not the order they can be imported in. */
export const SAMPLE_WORKBOOK: Record<SampleTab, Row[]> = {
  Offers: rows(25, (i) => ({ 'Offer ID': `OFF-${pad(i)}`, 'Application ID': application(i * 30), Status: i < 14 ? 'Accepted' : 'Declined', 'Sent Date': day(i * 20), 'Response Date': day(i * 20 + 5) })),
  Applications: rows(874, (i) => ({
    'Application ID': application(i), 'Candidate ID': `CAN-${pad(i % 812)}`, 'Job ID': `JOB-${pad(i % 22)}`, 'Current Stage': STAGES[i % 7]!,
    Status: i % 7 === 6 ? 'Hired' : 'Active', 'Applied Date': day(i), Source: i % 2 ? 'LinkedIn' : 'Referral',
  })),
  Employees: rows(60, (i) => ({
    'Employee ID': employee(i), 'Full Name': `Person Number${i}`, Email: `person${i}@example.com`, Department: DEPARTMENTS[i % 8]!, 'Job Title': 'Analyst',
    Location: LOCATIONS[(i * 3) % 8]!, 'Start Date': day(i * 7), 'End Date': i < 48 ? null : day(i * 7 + 200), 'Manager ID': i ? employee(0) : null,
  })),
  Departments: rows(8, (i) => ({ 'Department ID': `DEP-${i}`, 'Department Name': DEPARTMENTS[i]!, 'Cost Centre': `CC${100 + i}` })),
  Locations: rows(8, (i) => ({ 'Location ID': `LOC-${i}`, 'Location Name': LOCATIONS[i]!, Country: i < 5 ? 'Kenya' : 'Other' })),
  'Employment Events': rows(113, (i) => ({ 'Event ID': `EVT-${pad(i)}`, 'Employee ID': employee(i), 'Event Type': i % 2 ? 'Hire' : 'Promotion', 'Event Date': day(i * 3) })),
  Compensation: rows(266, (i) => ({ 'Comp ID': `CMP-${pad(i)}`, 'Employee ID': employee(i), 'Effective Date': day(i), 'Base Salary': 100000 + i * 10, Currency: 'KES' })),
  'Time Off': rows(140, (i) => ({ 'Request ID': `TO-${pad(i)}`, 'Employee ID': employee(i), 'Leave Type': i % 2 ? 'Annual' : 'Study', 'Start Date': day(i * 2), Days: (i % 5) + 1 })),
  'Performance Reviews': rows(191, (i) => ({ 'Review ID': `REV-${pad(i)}`, 'Employee ID': employee(i), 'Review Period': i % 2 ? '2026 H1' : '2025 H2', Rating: (i % 5) + 1 })),
  Jobs: rows(22, (i) => ({
    'Job ID': `JOB-${pad(i)}`, 'Job Title': `Role ${i}`, Department: DEPARTMENTS[i % 8]!, Status: i < 14 ? 'Filled' : 'Open', Openings: 1, 'Opened Date': day(i * 9),
    'Closed Date': i < 14 ? day(i * 9 + 51) : null,
  })),
  'Pipeline Stages': rows(12, (i) => ({ 'Stage Name': STAGES[i] ?? `Extra ${i}`, 'Stage Order': i + 1 })),
  Candidates: rows(812, (i) => ({ 'Candidate ID': `CAN-${pad(i)}`, 'Full Name': `Candidate Number${i}`, Email: `candidate${i}@example.com`, 'Applied Date': day(i) })),
  // Carries application and job IDs too, but is neither.
  'Stage History': rows(591, (i) => ({ 'History ID': `HIS-${pad(i)}`, 'Application ID': application(Math.floor(i / 2)), 'Job ID': `JOB-${pad(i % 22)}`, Stage: STAGES[i % 7]!, 'Entered Date': day(i) })),
  Interviews: rows(149, (i) => ({ 'Interview ID': `INT-${pad(i)}`, 'Application ID': application(i), 'Job ID': `JOB-${pad(i % 22)}`, 'Interview Date': day(i), Score: (i % 5) + 1 })),
};
