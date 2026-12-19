import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { getReportRun, saveReportSchedule, type ReportRunView } from '@koora/agent';
import type { EmailMessage } from '../../lib/email';
import { renderReportEmail, reportSendProcessor } from '../reportSend';
import { reportSchedulesProcessor } from '../reportSchedules';

// Tests never call a real AI provider.
vi.mock('@platform/ai', async (original) => ({ ...(await original<object>()), callWithFallback: async () => { throw new Error('no AI in tests'); } }));

const run = { id: 'r1', title: 'Monthly workforce report', periodLabel: 'November 2026', commentary: { summary: 'Up <2>.' } } as ReportRunView;

describe('renderReportEmail', () => {
  it('links into Koora for members only, and escapes the text', () => {
    const member = renderReportEmail('Acme <Ltd>', run, 'member');
    expect(member.html).toContain('/reports/runs/r1');
    expect(member.html).toContain('Up &lt;2&gt;.');
    const external = renderReportEmail('Acme <Ltd>', run, 'external');
    expect(external.html + external.text).not.toContain('/reports/runs/');
    expect(external.text).toContain('ask them to remove you');
  });
});

describe.skipIf(!hasTestDatabase)('scheduled report jobs', () => {
  let org = '';
  let owner = { id: '', email: '' };
  const now = new Date('2026-12-03T05:15:00Z');
  const queue = { add: vi.fn() };
  let sent: EmailMessage[] = [];
  const send = async (m: EmailMessage) => { sent.push(m); return { sent: true }; };

  beforeAll(async () => {
    org = (await createTestOrg(prisma, 'report-jobs')).id;
    const user = await createTestUser(prisma, { organisationId: org, role: 'OWNER' });
    owner = { id: user.id, email: user.email.toLowerCase() };
    await prisma.employee.create({ data: { organisationId: org, fullName: 'Ada Quill', startDate: new Date('2025-01-06') } });
  });
  beforeEach(async () => {
    sent = [];
    queue.add.mockReset().mockResolvedValue({});
    await prisma.reportRun.deleteMany({ where: { organisationId: org } });
  });
  afterAll(async () => {
    await deleteTestOrg(prisma, org);
    await prisma.user.deleteMany({ where: { id: owner.id } });
  });

  const schedule = (over = {}) =>
    saveReportSchedule(org, owner.id, 'monthly-workforce', { enabled: true, day: 3, hour: 8, timezone: 'Africa/Nairobi', recipients: [owner.email, 'board@example.com'], needsApproval: false, ...over }, new Date('2026-12-01T00:00:00Z'));
  const only = () => prisma.reportRun.findFirstOrThrow({ where: { organisationId: org } });
  const jobs = () => queue.add.mock.calls.filter(([, data]) => data.organisationId === org);
  const job = (runId: string) => ({ data: { organisationId: org, runId } });

  it('waits for approval when asked to, and tells the reviewer', async () => {
    await schedule({ needsApproval: true });
    await reportSchedulesProcessor(null, queue, now, send);
    const draft = await only();
    expect(draft).toMatchObject({ status: 'DRAFT', periodKey: '2026-11', scheduled: true });
    expect(jobs()).toEqual([]);
    expect(sent.map((m) => m.to)).toEqual([[owner.email]]);
    expect(sent[0]!.text).toContain(`/reports/runs/${draft.id}`);
    // A draft is never sent, even if a job for it exists.
    expect(await reportSendProcessor(job(draft.id), send, 0)).toEqual({ delivered: 0, left: 0 });
    expect(sent).toHaveLength(1);
    // Claimed: the same hour does nothing more.
    await reportSchedulesProcessor(null, queue, now, send);
    expect(await prisma.reportRun.count({ where: { organisationId: org } })).toBe(1);
  });

  it('tries again next hour when queueing fails, without a second report', async () => {
    await schedule();
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    await reportSchedulesProcessor(null, queue, now, send);
    await reportSchedulesProcessor(null, queue, new Date('2026-12-03T06:15:00Z'), send);
    expect(await prisma.reportRun.count({ where: { organisationId: org } })).toBe(1);
    expect(jobs()).toHaveLength(2);
  });

  it('sends one message each, and a retry only to those it missed', async () => {
    await schedule();
    await reportSchedulesProcessor(null, queue, now, send);
    const { id } = await only();
    const flaky = async (m: EmailMessage) => (m.to[0] === 'board@example.com' ? { sent: false, reason: 'mailbox full' } : send(m));
    await expect(reportSendProcessor(job(id), flaky, 0)).rejects.toThrow('mailbox full');
    expect(await only()).toMatchObject({ status: 'SENT', deliveredTo: [owner.email], lastStatus: 'Sent to 1 person. Not sent to 1 person: mailbox full.' });

    expect(await reportSendProcessor(job(id), send, 0)).toEqual({ delivered: 1, left: 0 });
    expect(sent.map((m) => m.to)).toEqual([[owner.email], ['board@example.com']]);
    expect(sent[1]!.attachments?.[0]?.filename).toBe('monthly-workforce-2026-11.pdf');
    expect(new Set(sent.map((m) => m.idempotencyKey)).size).toBe(2);
    expect((await getReportRun(org, id))!.run.lastStatus).toBe('Sent to 2 people.');

    await reportSendProcessor(job(id), send, 0);
    expect(sent).toHaveLength(2);
  });

  it('ignores a job that names another organisation', async () => {
    await schedule();
    await reportSchedulesProcessor(null, queue, now, send);
    const { id } = await only();
    expect(await reportSendProcessor({ data: { organisationId: 'someone-else', runId: id } }, send, 0)).toEqual({ delivered: 0, left: 0 });
    expect(sent).toEqual([]);
  });
});
