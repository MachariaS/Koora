import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { db, session, buildReport, audit, agent } = vi.hoisted(() => ({
  agent: { getReportSchedule: vi.fn(), getReportRun: vi.fn(), listReportRuns: vi.fn(), undelivered: vi.fn(() => []), findReportElsewhere: vi.fn(), wallClock: vi.fn() },
  db: {
    user: { findUnique: vi.fn(), findMany: vi.fn() }, organisation: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() }, employee: { count: vi.fn() }, pipelineRole: { count: vi.fn() },
  },
  session: { userId: 'clerk_1' as string | null },
  buildReport: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => session }));
vi.mock('@koora/db', () => ({ prisma: db, memberOfOrganisation: () => ({}) }));
vi.mock('@koora/agent', () => agent);
vi.mock('@/lib/audit', () => ({ audit }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
// Recharts needs a browser to measure itself.
vi.mock('@/components/analytics/HeadcountTrendChart', () => ({ HeadcountTrendChart: () => null }));
vi.mock('@/components/analytics/HiresVsAttritionChart', () => ({ HiresVsAttritionChart: () => null }));
// Real period rules, without the database the rest of the package needs.
vi.mock('@koora/analytics', async () => ({ ...(await vi.importActual<object>('../../../../../../packages/analytics/src/reports')), buildReport }));

import ReportPage from '../[key]/page';
import ReportsPage from '../page';
import RunPage from '../runs/[id]/page';

const ACME = { name: 'Acme', timezone: 'Africa/Nairobi', dateFormat: 'DMY', weekStart: 1, managedBy: null };
const open = async (key: string, query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(await ReportPage({ params: Promise.resolve({ key }), searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.clearAllMocks();
  session.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1' });
  db.user.findMany.mockResolvedValue([]);
  agent.undelivered.mockReturnValue([]);
  agent.listReportRuns.mockResolvedValue([]);
  agent.getReportSchedule.mockResolvedValue({ enabled: false, day: 3, hour: 8, timezone: 'UTC', recipients: [], needsApproval: true, nextRunAt: null, lastStatus: null, members: [] });
  for (const read of [db.organisation.findUnique, db.organisation.findUniqueOrThrow]) read.mockResolvedValue(ACME);
  agent.wallClock.mockImplementation((_zone: string, at: Date) => at);
  agent.findReportElsewhere.mockResolvedValue(null);
  db.employee.count.mockResolvedValue(3);
  db.pipelineRole.count.mockResolvedValue(6);
  buildReport.mockImplementation(async (_org: string, _key: string, period: { label: string }) => ({
    cadence: 'month', period, previousLabel: 'October 2026', inProgress: false, asOf: new Date('2026-12-19'), opening: 2, closing: 3,
    figures: [{ key: 'headcount', label: 'Headcount', format: 'number', value: 3, previous: 2, formula: 'People in post on the last day.' }],
    trend: [], departments: [], mix: { location: [], employmentType: [{ label: 'FULL_TIME', count: 3 }] }, openRoles: 1, notes: [],
  }));
});

describe('report page', () => {
  it('builds the asked period for the reader’s own organisation', async () => {
    const html = await open('monthly-workforce', { period: '2026-11' });
    expect(buildReport).toHaveBeenCalledWith('org1', 'monthly-workforce', expect.objectContaining({ key: '2026-11' }), expect.any(Date), expect.any(Date));
    expect(html).toContain('Acme');
    expect(html).toContain('Up 1 from 2 in October 2026');
    expect(html).toContain('People in post on the last day.');
    expect(html).toContain('Full time');
    expect(audit).not.toHaveBeenCalled();
  });

  it('falls back to the latest complete period for a bad or future one', async () => {
    for (const period of ['2999-01', 'nonsense', ['2026-11', '2026-10']]) {
      await open('monthly-workforce', { period });
      expect(buildReport.mock.lastCall![2].to.getTime()).toBeLessThanOrEqual(Date.now());
    }
  });

  it('logs the PDF copy once it is opened', async () => {
    await open('monthly-workforce', { period: '2026-11', print: '1' });
    expect(audit).toHaveBeenCalledWith(
      { id: 'u1', organisationId: 'org1' }, 'report.export_pdf',
      expect.objectContaining({ type: 'report', id: 'monthly-workforce:2026-11' }), undefined, { dedupeMinutes: 10 },
    );
  });

  it('shows an empty state, and logs nothing, without employees', async () => {
    db.employee.count.mockResolvedValue(0);
    expect(await open('monthly-workforce', { print: '1' })).toContain('No employee data yet');
    expect(buildReport).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('refuses unknown reports, signed-out visitors and people without an organisation', async () => {
    await expect(open('payroll')).rejects.toThrow('NOT_FOUND');
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: null });
    await expect(open('monthly-workforce')).rejects.toThrow('REDIRECT /dashboard');
    session.userId = null;
    await expect(open('monthly-workforce')).rejects.toThrow('REDIRECT /sign-in');
    expect(buildReport).not.toHaveBeenCalled();
  });
});

describe('weekly hiring report (F7)', () => {
  const figure = (key: string, label: string, value: number | null, previous: number | null, moment = false) => ({ key, label, format: 'number', value, previous, moment, formula: `${label}.` });
  const weekly = (over = {}) => ({
    key: 'weekly-hiring', cadence: 'week', period: { key: '2026-12-07', label: '7–13 December 2026' }, previousLabel: '30 November – 6 December 2026', inProgress: false, asOf: new Date(2026, 11, 13, 23),
    figures: [figure('openRoles', 'Open roles', 6, 7, true), figure('newApplications', 'New applications', 18, 13), figure('offersMade', 'Offers made', null, null), figure('activeCandidates', 'Active candidates', 33, null, true)],
    hiring: {
      countedAt: new Date(2026, 11, 14, 8), comparedAt: new Date(2026, 11, 7, 8), openPositions: 9,
      stages: [{ stage: 'Applied', count: 17, previous: 15 }, { stage: 'Panel', count: 0, previous: 2 }, { stage: 'Trial day', count: 3, previous: null }],
      roles: [{ title: 'Backend Engineer', department: 'Engineering', positions: 1, daysOpen: 91, newApplications: 0, active: 0 }, { title: 'Marketing Intern', department: null, positions: 2, daysOpen: null, newApplications: 12, active: 12 }],
    },
    notes: [], ...over,
  });
  const role = (r: string) => db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: r });
  const at = new Date(2026, 11, 16, 9);
  beforeEach(() => {
    vi.useFakeTimers({ now: at, toFake: ['Date'] });
    buildReport.mockResolvedValue(weekly());
  });
  afterEach(() => void vi.useRealTimers());

  it('opens on the last full week, and compares it in plain words', async () => {
    const html = await open('weekly-hiring');
    expect(buildReport.mock.lastCall![2]).toMatchObject({ key: '2026-12-07' });
    for (const text of ['Down 1 from 7 a week earlier', '9 positions', 'Up 5 from 13 in the week before', 'Nothing to compare in the week before', 'Nothing kept from a week earlier', 'Active applications for open roles on 14 December 2026, next to 7 December 2026', 'Backend Engineer', '>None<']) expect(html).toContain(text);
    // Unknown a week earlier is not zero.
    expect(html).toMatch(/>Trial day<.*>3<\/td><td[^>]*>—<\/td>/);
    expect(html).not.toContain('Open roles today');
    expect(html).not.toContain('By department');
    // Those who cannot change it are not offered the start of the week.
    expect(html).not.toContain('Weeks start on');
  });

  it('follows the organisation’s clock and the day its weeks start', async () => {
    db.organisation.findUniqueOrThrow.mockResolvedValue({ ...ACME, weekStart: 7 });
    role('OWNER');
    agent.getReportSchedule.mockResolvedValue({ enabled: true, day: 7, hour: 8, timezone: 'Africa/Nairobi', recipients: ['a@x.co'], needsApproval: true, nextRunAt: null, lastStatus: null, members: [] });
    const html = await open('weekly-hiring');
    expect(buildReport.mock.lastCall![2]).toMatchObject({ key: '2026-12-06' });
    expect(html).toContain('Weeks start on');
    expect(html).toContain('Every Sunday at 08:00, Africa/Nairobi, to 1 person.');
    expect(html).toContain('<option value="2026-12-13">13–19 December 2026</option>');
    // A link to a week that starts on another day still opens, in its place in the list.
    const linked = await open('weekly-hiring', { period: '2026-12-07' });
    expect(buildReport.mock.lastCall![2]).toMatchObject({ key: '2026-12-07' });
    expect(linked).toMatch(/value="2026-12-13">.*value="2026-12-07" selected="">.*value="2026-12-06">/);

    agent.wallClock.mockReturnValue(new Date(2026, 11, 20, 1));
    await open('weekly-hiring');
    expect(agent.wallClock).toHaveBeenCalledWith('Africa/Nairobi', at);
    expect(buildReport.mock.lastCall!.slice(2)).toEqual([expect.objectContaining({ key: '2026-12-13' }), new Date(2026, 11, 20, 1), at]);
  });

  it('says what is not there: a running week, a past week’s roles, no jobs', async () => {
    const past = weekly({ inProgress: true });
    buildReport.mockResolvedValue({ ...past, hiring: { ...past.hiring, comparedAt: null, stages: [], roles: null } });
    const html = await open('weekly-hiring', { period: '2026-12-14' });
    expect(html).toContain('so compare them with the full week before with care');
    expect(html).toContain('No candidates are active on the open roles.');
    expect(html).toContain('Koora keeps only the totals of past weeks');
    expect(html).not.toContain('A week earlier');
    db.pipelineRole.count.mockResolvedValue(0);
    const empty = await open('weekly-hiring');
    expect(empty).toContain('No hiring data yet');
    expect(empty).not.toContain('employee');
  });

  it('puts the agency’s logo and name on a client’s reports', async () => {
    expect(await open('weekly-hiring')).not.toContain('Prepared by');
    db.organisation.findUniqueOrThrow.mockResolvedValue({ ...ACME, managedBy: { name: 'Bright Talent', brandLogoUrl: 'https://bright.example/logo.png' } });
    const html = await open('weekly-hiring');
    expect(html).toContain('Prepared by Bright Talent');
    expect(html).toContain('src="https://bright.example/logo.png"');
  });

  it('lets an Admin edit the words of its own sections', async () => {
    role('ADMIN');
    agent.getReportRun.mockResolvedValue({
      run: {
        id: 'r1', reportKey: 'weekly-hiring', title: 'Weekly hiring report', periodKey: '2026-12-07', periodLabel: '7–13 December 2026', status: 'DRAFT', revision: 1,
        commentary: { summary: 'Busy week.', notes: { stages: 'Most at Applied.', roles: '' }, source: 'rules' }, hiddenSections: [], recipients: [], deliveredTo: [], approvedByLabel: null, sentAt: null, createdAt: at, lastStatus: null,
      },
      report: { ...weekly(), builtAt: at, agency: { name: 'Bright Talent', logoUrl: null } },
    });
    const html = renderToStaticMarkup(await RunPage({ params: Promise.resolve({ id: 'r1' }) }));
    expect(html).toContain('id="note-stages"');
    expect(html).toContain('id="note-roles"');
    expect(html).not.toContain('id="note-trend"');
    expect(html).toContain('Prepared by Bright Talent');
  });

  it('offers to switch when the report belongs to another organisation the reader is in', async () => {
    agent.getReportRun.mockResolvedValue(null);
    const openRun = async () => renderToStaticMarkup(await RunPage({ params: Promise.resolve({ id: 'r9' }) }));
    await expect(openRun()).rejects.toThrow('NOT_FOUND');
    agent.findReportElsewhere.mockResolvedValue({ organisationId: 'org2', name: 'Mara Foods' });
    const html = await openRun();
    expect(agent.findReportElsewhere).toHaveBeenLastCalledWith('u1', 'r9');
    expect(html).toContain('This report belongs to Mara Foods');
    expect(html).toContain('You are working in Acme now.');
    expect(html).toContain('Switch to Mara Foods and open it');
  });
});

describe('prepared reports', () => {
  const run = (status: string, over = {}) => ({
    id: 'r1', reportKey: 'monthly-workforce', title: 'Monthly workforce report', periodKey: '2026-11', periodLabel: 'November 2026', status, revision: 1,
    commentary: { summary: 'We grew.', notes: { trend: 'Steady.', departments: '', mix: 'Mostly full time.' }, source: 'rules' },
    hiddenSections: ['mix'], recipients: [], deliveredTo: [], approvedByLabel: null, sentAt: new Date('2026-12-03'), createdAt: new Date('2026-12-03'), lastStatus: null, ...over,
  });
  const openRun = async (status: string) => {
    agent.getReportRun.mockResolvedValue({ run: run(status), report: { ...(await buildReport('org1', '', { label: 'November 2026' })), builtAt: new Date('2026-12-03') } });
    return renderToStaticMarkup(await RunPage({ params: Promise.resolve({ id: 'r1' }) }));
  };
  const role = (r: string) => db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: r });

  it('shows Members a sent report with its commentary, without hidden sections or controls', async () => {
    role('MEMBER');
    const html = await openRun('SENT');
    expect(agent.getReportRun).toHaveBeenCalledWith('org1', 'r1');
    expect(html).toContain('We grew.');
    expect(html).toContain('Figures as of 3 December 2026');
    expect(html).not.toContain('Mostly full time.');
    expect(html).not.toContain('Approve and send');
  });

  it('keeps drafts from Members, and lets an Admin review them', async () => {
    role('MEMBER');
    for (const status of ['DRAFT', 'APPROVED']) await expect(openRun(status)).rejects.toThrow('NOT_FOUND');
    role('ADMIN');
    expect(await openRun('DRAFT')).toContain('Approve and send');
  });

  it('lists drafts, and offers sending, to Owners and Admins only', async () => {
    agent.listReportRuns.mockImplementation(async (_org: string, o: { unsent: boolean }) => [run(o.unsent ? 'DRAFT' : 'SENT')]);
    role('MEMBER');
    expect(renderToStaticMarkup(await ReportsPage())).not.toContain('Waiting to be sent');
    expect(agent.listReportRuns).not.toHaveBeenCalledWith('org1', { unsent: true });
    expect(await open('monthly-workforce')).not.toContain('Prepare to send');
    role('OWNER');
    expect(renderToStaticMarkup(await ReportsPage())).toContain('Waiting to be sent');
    expect(await open('monthly-workforce')).toContain('Prepare to send');
  });
});
