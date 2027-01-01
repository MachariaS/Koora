import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, agent, pdf, audit, add, fetchLogo, VersionError } = vi.hoisted(() => {
  class VersionError extends Error {
    constructor(message: string, readonly status = 400) {
      super(message);
    }
  }
  return {
    db: { user: { findUnique: vi.fn() }, organisation: { findUnique: vi.fn() }, reportRun: { updateMany: vi.fn() } },
    agent: {
      createReportDraft: vi.fn(), updateReportDraft: vi.fn(), refreshReportDraft: vi.fn(), deleteReportDraft: vi.fn(),
      approveReportRun: vi.fn(), reopenReportRun: vi.fn(), getReportRun: vi.fn(), saveReportSchedule: vi.fn(), undelivered: vi.fn(),
    },
    pdf: { renderReportPdf: vi.fn(), reportFileName: vi.fn() },
    audit: vi.fn(),
    add: vi.fn(),
    fetchLogo: vi.fn(),
    VersionError,
  };
});

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ ...agent, VersionError, REPORT_SECTIONS: ['trend', 'departments', 'mix', 'stages', 'roles'] }));
vi.mock('@koora/connectors', () => ({ fetchLogo }));
vi.mock('@koora/agent/report-pdf', () => pdf);
vi.mock('@koora/analytics', () => ({ isReportKey: (k: string) => k === 'monthly-workforce' || k === 'weekly-hiring', REPORT_KEYS: ['weekly-hiring', 'monthly-workforce'] }));
vi.mock('@/lib/audit', () => ({ audit }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => ({ add })));

import { PUT } from '../schedules/[key]/route';
import { POST as create } from '../runs/route';
import { DELETE, PATCH } from '../runs/[id]/route';
import { GET as download } from '../runs/[id]/pdf/route';
import { POST as refresh } from '../runs/[id]/refresh/route';
import { POST as reopen } from '../runs/[id]/reopen/route';
import { POST as send } from '../runs/[id]/send/route';

const req = (body: unknown = {}) => new NextRequest('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const at = { params: Promise.resolve({ id: 'r1' }) };
const key = (k: string) => ({ params: Promise.resolve({ key: k }) });
const run = (over = {}) => ({ id: 'r1', title: 'Monthly', periodLabel: 'November 2026', status: 'DRAFT', recipients: [{ email: 'a@x.co', kind: 'member' }, { email: 'b@y.co', kind: 'external' }], deliveredTo: [], ...over });
const as = (role: string) => db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role, name: 'Ada', email: 'ada@x.co' });
const schedule = { enabled: true, day: 3, hour: 8, timezone: 'UTC', recipients: ['A@x.co'], needsApproval: true };

beforeEach(() => {
  vi.resetAllMocks();
  as('ADMIN');
  db.organisation.findUnique.mockResolvedValue({ name: 'Acme' });
  for (const f of [agent.createReportDraft, agent.updateReportDraft, agent.refreshReportDraft, agent.deleteReportDraft, agent.reopenReportRun]) f.mockResolvedValue(run());
  agent.approveReportRun.mockResolvedValue(run({ status: 'APPROVED' }));
  agent.getReportRun.mockResolvedValue({ run: run(), report: {} });
  agent.undelivered.mockReturnValue([{}]);
  pdf.renderReportPdf.mockResolvedValue(new Uint8Array([1]));
  pdf.reportFileName.mockReturnValue('m.pdf');
});

describe('report routes', () => {
  it('lets only Owners and Admins change anything', async () => {
    as('MEMBER');
    const replies = await Promise.all([
      create(req({ reportKey: 'monthly-workforce', period: '2026-11' })), PATCH(req({ revision: 1 }), at), DELETE(req(), at),
      refresh(req({ revision: 1 }), at), reopen(req(), at), send(req({ revision: 1 }), at), PUT(req(schedule), key('monthly-workforce')),
    ]);
    expect(replies.map((r) => r.status)).toEqual(Array(7).fill(403));
    for (const f of Object.values(agent)) expect(f).not.toHaveBeenCalled();
  });

  it('approves the revision on screen, queues the emails, and logs counts without addresses', async () => {
    expect((await send(req({ revision: 4 }), at)).status).toBe(202);
    expect(agent.approveReportRun).toHaveBeenCalledWith('org1', 'r1', 4, 'Ada');
    expect(add).toHaveBeenCalledWith('report-send', { organisationId: 'org1', runId: 'r1' }, expect.objectContaining({ attempts: 3 }));
    expect(audit).toHaveBeenCalledWith(expect.anything(), 'report.approve', expect.anything(), { recipients: 2, external: 1 });
  });

  it('queues nothing when the draft changed, and says so', async () => {
    agent.approveReportRun.mockRejectedValue(new VersionError('Changed', 409));
    expect((await send(req({ revision: 1 }), at)).status).toBe(409);
    expect(add).not.toHaveBeenCalled();
  });

  it('retries only while someone has not been reached', async () => {
    agent.getReportRun.mockResolvedValue({ run: run({ status: 'SENT' }), report: {} });
    expect((await send(req({ revision: 1 }), at)).status).toBe(202);
    expect(agent.approveReportRun).not.toHaveBeenCalled();
    agent.undelivered.mockReturnValue([]);
    expect((await send(req({ revision: 1 }), at)).status).toBe(409);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('leaves a note on the report when the queue is down', async () => {
    add.mockRejectedValue(new Error('down'));
    expect((await send(req({ revision: 1 }), at)).status).toBe(503);
    expect(db.reportRun.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', organisationId: 'org1' }, data: { lastStatus: expect.stringContaining('Not sent') } });
  });

  it('gives Members the PDF of a sent report only', async () => {
    as('MEMBER');
    expect((await download(req(), at)).status).toBe(404);
    agent.getReportRun.mockResolvedValue({ run: run({ status: 'SENT' }), report: {} });
    const res = await download(req(), at);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('prepares and edits the weekly report, whose periods are days', async () => {
    expect((await create(req({ reportKey: 'weekly-hiring', period: '2026-12-07' }))).status).toBe(201);
    expect(agent.createReportDraft).toHaveBeenCalledWith('org1', 'weekly-hiring', '2026-12-07');
    expect((await PATCH(req({ revision: 2, notes: { stages: 'Steady' }, hiddenSections: ['roles'] }), at)).status).toBe(200);
    expect(agent.updateReportDraft).toHaveBeenCalledWith('org1', 'r1', 2, { notes: { stages: 'Steady' }, hiddenSections: ['roles'] });
    expect((await PATCH(req({ revision: 2, notes: { salaries: 'x' } }), at)).status).toBe(422);
  });

  it('fetches an agency’s logo for the PDF, and nothing when there is none', async () => {
    await download(req(), at);
    expect(fetchLogo).not.toHaveBeenCalled();
    const logo = new Uint8Array([2]);
    fetchLogo.mockResolvedValue(logo);
    const report = { agency: { name: 'Bright', logoUrl: 'https://bright.example/l.png' } };
    agent.getReportRun.mockResolvedValue({ run: run(), report });
    expect((await download(req(), at)).status).toBe(200);
    expect(fetchLogo).toHaveBeenCalledWith('https://bright.example/l.png');
    expect(pdf.renderReportPdf).toHaveBeenLastCalledWith('Acme', run(), report, logo);
  });

  it('checks what it is sent', async () => {
    expect((await create(req({ reportKey: 'payroll', period: '2026-11' }))).status).toBe(422);
    expect((await PATCH(req({ revision: 1, status: 'SENT' }), at)).status).toBe(422);
    expect((await PATCH(req({ revision: 1, recipients: ['nope'] }), at)).status).toBe(422);
    expect((await PUT(req({ ...schedule, day: 31 }), key('monthly-workforce'))).status).toBe(422);
    expect((await PUT(req(schedule), key('payroll'))).status).toBe(404);
    expect((await PUT(req(schedule), key('monthly-workforce'))).status).toBe(200);
    expect(agent.saveReportSchedule).toHaveBeenCalledWith('org1', 'u1', 'monthly-workforce', { ...schedule, recipients: ['a@x.co'] });
  });
});
