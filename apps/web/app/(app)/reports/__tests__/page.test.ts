import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, session, buildReport, audit, agent } = vi.hoisted(() => ({
  agent: { getReportSchedule: vi.fn(), getReportRun: vi.fn(), listReportRuns: vi.fn(), undelivered: vi.fn(() => []) },
  db: { user: { findUnique: vi.fn(), findMany: vi.fn() }, organisation: { findUnique: vi.fn() }, employee: { count: vi.fn() } },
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
  db.organisation.findUnique.mockResolvedValue({ name: 'Acme' });
  db.employee.count.mockResolvedValue(3);
  buildReport.mockImplementation(async (_org: string, _key: string, period: { label: string }) => ({
    cadence: 'month', period, previousLabel: 'October 2026', inProgress: false, asOf: new Date('2026-12-19'), opening: 2, closing: 3,
    figures: [{ key: 'headcount', label: 'Headcount', format: 'number', value: 3, previous: 2, formula: 'People in post on the last day.' }],
    trend: [], departments: [], mix: { location: [], employmentType: [{ label: 'FULL_TIME', count: 3 }] }, openRoles: 1, notes: [],
  }));
});

describe('report page', () => {
  it('builds the asked period for the reader’s own organisation', async () => {
    const html = await open('monthly-workforce', { period: '2026-11' });
    expect(buildReport).toHaveBeenCalledWith('org1', 'monthly-workforce', expect.objectContaining({ key: '2026-11' }));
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
