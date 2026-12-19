import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { ReportData } from '@koora/analytics';

const { ai } = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock('@platform/ai', async (original) => ({ ...(await original<object>()), callWithFallback: ai }));

import { commentaryFacts, draftCommentary, numbersCheckOut, ruleCommentary } from '../reportCommentary';
import { renderReportPdf, reportFileName } from '../reportPdf';
import {
  approveReportRun, checkTimezone, createReportDraft, createScheduledRun, currentRecipients, deleteReportDraft, getReportRun, getReportSchedule,
  listReportRuns, nextReportTime, refreshReportDraft, reopenReportRun, saveReportSchedule, scheduledPeriod, undelivered, updateReportDraft,
} from '../reports';

const report: ReportData = {
  key: 'monthly-workforce', title: 'Monthly workforce report', cadence: 'month',
  period: { key: '2026-11', label: 'November 2026', from: new Date(2026, 10, 1), to: new Date(2026, 10, 30) },
  previousLabel: 'October 2026', inProgress: false, asOf: new Date(2026, 10, 30), opening: 40, closing: 42,
  figures: [
    { key: 'headcount', label: 'Headcount', format: 'number', value: 42, previous: 40, formula: 'People in post.' },
    { key: 'hires', label: 'Hires', format: 'number', value: 3, previous: 1, formula: 'Started.' },
    { key: 'leavers', label: 'Leavers', format: 'number', value: 1, previous: 2, formula: 'Left.' },
  ],
  trend: [{ label: 'Oct', headcount: 40, hires: 1, leavers: 2 }, { label: 'Nov', headcount: 42, hires: 3, leavers: 1 }],
  departments: [{ department: 'Sales', opening: 10, hires: 2, leavers: 0, closing: 12 }, { department: 'Finance', opening: 5, hires: 0, leavers: 1, closing: 4 }],
  mix: { location: [{ label: 'Nairobi', count: 30 }], employmentType: [{ label: 'FULL_TIME', count: 35 }] },
  openRoles: 2, notes: [],
} as unknown as ReportData;

describe('report commentary', () => {
  it('writes a plain draft whose every number is in the report', () => {
    const rules = ruleCommentary(report);
    expect(rules.source).toBe('rules');
    expect(rules.notes.departments).toContain('Sales grew the most, from 10 to 12.');
    expect(rules.notes.departments).toContain('Finance shrank the most, from 5 to 4.');
    expect(rules.notes.mix).toContain('Nairobi');
  });

  it('rejects numbers that were not given, in digits or words', () => {
    const facts = commentaryFacts(report, ruleCommentary(report));
    expect(numbersCheckOut('Headcount is 42.', facts)).toBe(true);
    expect(numbersCheckOut('Headcount is 43.', facts)).toBe(false);
    expect(numbersCheckOut('Hiring doubled.', facts)).toBe(false);
  });
});

describe('report times', () => {
  const at = (cadence: 'month' | 'quarter', timezone: string, from: string, day = 3, hour = 8) => nextReportTime(cadence, { day, hour, timezone }, new Date(from)).toISOString();

  it('runs at the local hour, this month or the next', () => {
    expect(at('month', 'Africa/Nairobi', '2026-12-01T00:00:00Z')).toBe('2026-12-03T05:00:00.000Z');
    expect(at('month', 'Africa/Nairobi', '2026-12-03T05:00:00Z')).toBe('2027-01-03T05:00:00.000Z');
  });

  it('keeps the local hour across clock changes', () => {
    expect(at('month', 'Europe/London', '2026-03-04T00:00:00Z', 1)).toBe('2026-04-01T07:00:00.000Z');
    expect(at('month', 'America/New_York', '2026-11-02T00:00:00Z', 1)).toBe('2026-12-01T13:00:00.000Z');
  });

  it('runs quarterly reports in the month after the quarter', () => {
    expect(at('quarter', 'UTC', '2026-12-19T00:00:00Z')).toBe('2027-01-03T08:00:00.000Z');
  });

  it('reports on the month that has ended where the schedule lives', () => {
    // 31 December, 21:00 UTC is already 1 January in Auckland.
    const now = new Date('2026-12-31T21:00:00Z');
    expect(scheduledPeriod('monthly-workforce', 'Pacific/Auckland', now).key).toBe('2026-12');
    expect(scheduledPeriod('monthly-workforce', 'UTC', now).key).toBe('2026-11');
  });

  it('refuses a made-up time zone', () => expect(() => checkTimezone('Mars/Base')).toThrow('valid time zone'));
});

describe.skipIf(!hasTestDatabase)('scheduled reports', () => {
  let org = '';
  let other = '';
  let owner = { id: '', email: '' };
  const orgs: string[] = [];
  const users: string[] = [];
  const KEY = 'monthly-workforce' as const;

  beforeAll(async () => {
    for (const name of ['reports-a', 'reports-b']) orgs.push((await createTestOrg(prisma, name)).id);
    [org, other] = orgs as [string, string];
    const user = await createTestUser(prisma, { organisationId: org, role: 'OWNER' });
    users.push(user.id);
    owner = { id: user.id, email: user.email.toLowerCase() };
    await prisma.employee.createMany({
      data: [
        { organisationId: org, fullName: 'Ada Quill', department: 'Sales', location: 'Nairobi', startDate: new Date('2025-01-06') },
        { organisationId: org, fullName: 'Ben Marsh', department: 'Sales', location: 'Nairobi', startDate: new Date('2026-11-09') },
      ],
    });
  });
  beforeEach(async () => {
    ai.mockReset().mockRejectedValue(new Error('no AI in tests'));
    await prisma.reportRun.deleteMany({ where: { organisationId: { in: orgs } } });
    await prisma.reportSchedule.deleteMany({ where: { organisationId: { in: orgs } } });
  });
  afterAll(async () => {
    for (const id of orgs) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  const schedule = (over = {}) => saveReportSchedule(org, owner.id, KEY, { enabled: true, day: 3, hour: 8, timezone: 'Africa/Nairobi', recipients: [owner.email, 'board@example.com'], needsApproval: true, ...over }, new Date('2026-12-01T00:00:00Z'));
  const row = () => prisma.reportSchedule.findFirstOrThrow({ where: { organisationId: org } });

  it('never sends employee names to the AI, and uses its text only when the numbers hold', async () => {
    const sent: string[] = [];
    const reply = (summary: string) => async (facts: string) => { sent.push(facts); return JSON.stringify({ summary, trend: '', departments: '', mix: '' }); };
    expect((await draftCommentary(org, report, reply('Headcount reached 42.'))).source).toBe('ai');
    expect((await draftCommentary(org, report, reply('Headcount reached 99.'))).source).toBe('rules');
    expect((await draftCommentary(org, report, async () => 'not json')).source).toBe('rules');
    expect((await draftCommentary(org, report, () => new Promise(() => {}), 10)).source).toBe('rules');
    expect(sent.join()).not.toMatch(/Ada|Quill|Ben Marsh/);
  });

  it('saves a schedule, marking people outside the organisation', async () => {
    const saved = await schedule();
    expect(saved).toMatchObject({ enabled: true, nextRunAt: '2026-12-03T05:00:00.000Z', recipients: [owner.email, 'board@example.com'] });
    expect((await row()).recipients).toEqual([{ email: owner.email, kind: 'member' }, { email: 'board@example.com', kind: 'external' }]);
    await expect(schedule({ recipients: [] })).rejects.toThrow('at least one recipient');
    expect((await getReportSchedule(other, KEY)).enabled).toBe(false);
    expect((await schedule({ enabled: false })).nextRunAt).toBeNull();
  });

  it('freezes the figures of a draft until it is refreshed', async () => {
    const draft = await createReportDraft(org, KEY, '2026-11');
    const headcount = async () => (await getReportRun(org, draft.id))!.report.figures.find((f) => f.key === 'headcount')!.value;
    expect(await headcount()).toBe(2);
    const extra = await prisma.employee.create({ data: { organisationId: org, fullName: 'Cy Dale', startDate: new Date('2026-11-01') } });
    try {
      expect(await headcount()).toBe(2);
      const fresh = await refreshReportDraft(org, draft.id, draft.revision);
      expect(await headcount()).toBe(3);
      expect(fresh.revision).toBe(draft.revision + 1);
    } finally {
      await prisma.employee.delete({ where: { id: extra.id } });
    }
    await expect(createReportDraft(org, KEY, '2026-11')).rejects.toMatchObject({ status: 409 });
    await expect(createReportDraft(org, KEY, '2999-01')).rejects.toThrow('has started');
    await expect(createReportDraft(other, KEY, '2026-11')).rejects.toThrow('no employee data');
  });

  it('refuses to overwrite or approve a version the person has not seen', async () => {
    const draft = await createReportDraft(org, KEY, '2026-11');
    await expect(approveReportRun(org, draft.id, draft.revision, 'Ada')).rejects.toThrow('at least one recipient');
    const edited = await updateReportDraft(org, draft.id, draft.revision, { summary: 'Mine', recipients: [owner.email], hiddenSections: ['mix'] });
    expect(edited.commentary).toMatchObject({ summary: 'Mine', notes: draft.commentary.notes });
    await expect(updateReportDraft(org, draft.id, draft.revision, { summary: 'Late' })).rejects.toMatchObject({ status: 409 });
    await expect(approveReportRun(org, draft.id, draft.revision, 'Ada')).rejects.toMatchObject({ status: 409 });
    expect(await approveReportRun(org, draft.id, edited.revision, 'Ada')).toMatchObject({ status: 'APPROVED', approvedByLabel: 'Ada' });
    await expect(updateReportDraft(org, draft.id, edited.revision + 1, { summary: 'After' })).rejects.toThrow('approved');
    await expect(deleteReportDraft(org, draft.id)).rejects.toMatchObject({ status: 409 });
  });

  it('reopens only a failed report that reached nobody', async () => {
    const draft = await createReportDraft(org, KEY, '2026-11');
    const ready = await updateReportDraft(org, draft.id, draft.revision, { recipients: [owner.email] });
    await approveReportRun(org, draft.id, ready.revision, 'Ada');
    await expect(reopenReportRun(org, draft.id)).rejects.toMatchObject({ status: 409 });
    await prisma.reportRun.update({ where: { id: draft.id }, data: { lastStatus: 'Not sent' } });
    expect((await reopenReportRun(org, draft.id)).status).toBe('DRAFT');
  });

  it('keeps one organisation’s reports from another', async () => {
    const draft = await createReportDraft(org, KEY, '2026-11');
    expect(await getReportRun(other, draft.id)).toBeNull();
    expect(await listReportRuns(other, { unsent: true })).toEqual([]);
    for (const attempt of [
      () => updateReportDraft(other, draft.id, 1, { summary: 'x' }), () => refreshReportDraft(other, draft.id, 1), () => deleteReportDraft(other, draft.id),
      () => approveReportRun(other, draft.id, 1, 'x'), () => reopenReportRun(other, draft.id),
    ]) await expect(attempt()).rejects.toMatchObject({ status: 404 });
    expect((await getReportRun(org, draft.id))!.run).toMatchObject({ status: 'DRAFT', revision: 1 });
  });

  it('prepares each period once, and never uses AI text without review', async () => {
    ai.mockResolvedValue(JSON.stringify({ summary: 'Headcount is 2.', trend: '', departments: '', mix: '' }));
    await schedule({ needsApproval: false });
    const now = new Date('2026-12-03T05:15:00Z');
    const first = await createScheduledRun(await row(), now);
    expect(first).toMatchObject({ created: true, run: { status: 'APPROVED', periodKey: '2026-11', commentary: { source: 'rules' } } });
    expect(ai).not.toHaveBeenCalled();
    expect(await createScheduledRun(await row(), now)).toMatchObject({ created: false, run: { id: first.run.id } });
    expect(undelivered({ ...first.run, deliveredTo: [owner.email] })).toEqual([{ email: 'board@example.com', kind: 'external' }]);
  });

  it('drops a member who has left, and keeps outside addresses', async () => {
    expect(await currentRecipients(org, [{ email: 'left@example.com', kind: 'member' }, { email: 'board@example.com', kind: 'external' }, { email: owner.email, kind: 'external' }]))
      .toEqual([{ email: 'board@example.com', kind: 'external' }, { email: owner.email, kind: 'member' }]);
  });

  it('draws a PDF from the frozen figures', async () => {
    const draft = await createReportDraft(org, KEY, '2026-11');
    const found = (await getReportRun(org, draft.id))!;
    const pdf = await renderReportPdf('Łódź Ltd 日本', found.run, found.report);
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe('%PDF-');
    expect(reportFileName(found.run)).toBe('monthly-workforce-2026-11.pdf');
  });
});
