import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedHiringSample } from '@koora/db/src/testingSample';
import { recordHiringState } from '@koora/analytics';
import { approveReportRun, saveReportSchedule } from '@koora/agent';
import { readPdf, TINY_PNG } from '@koora/agent/testing-pdf';
import type { EmailMessage } from '../../lib/email';
import { hiringSnapshotsProcessor } from '../hiringSnapshots';
import { reportSendProcessor, type ReportSendJobData } from '../reportSend';
import { reportSchedulesProcessor } from '../reportSchedules';

// Tests never call a real AI provider.
vi.mock('@platform/ai', async (original) => ({ ...(await original<object>()), callWithFallback: async () => { throw new Error('no AI in tests'); } }));

// An agency (F4.2) whose two clients each get their own hiring report on Monday morning.
describe.skipIf(!hasTestDatabase)('weekly hiring reports of an agency', () => {
  let agency = '';
  let mara = '';
  let tana = '';
  let consultant = { id: '', email: '' };
  const LOGO = 'https://bright.example/logo.png';
  const monday = new Date('2026-12-14T05:15:00Z');
  let sent: EmailMessage[] = [];
  const send = async (m: EmailMessage) => { sent.push(m); return { sent: true }; };
  const getLogo = vi.fn(async () => TINY_PNG);
  const jobs: ReportSendJobData[] = [];
  const queue = { add: async (_name: string, data: ReportSendJobData) => void (data.organisationId === mara || data.organisationId === tana ? jobs.push(data) : 0) };

  beforeAll(async () => {
    agency = (await createTestOrg(prisma, 'agency')).id;
    mara = (await createTestOrg(prisma, 'mara')).id;
    tana = (await createTestOrg(prisma, 'tana')).id;
    await prisma.organisation.update({ where: { id: agency }, data: { name: 'Bright Talent', brandLogoUrl: LOGO } });
    await prisma.organisation.update({ where: { id: mara }, data: { name: 'Mara Foods', managedByOrganisationId: agency } });
    await prisma.organisation.update({ where: { id: tana }, data: { name: 'Tana Logistics', managedByOrganisationId: agency } });
    const user = await createTestUser(prisma, { organisationId: agency, role: 'OWNER' });
    consultant = { id: user.id, email: user.email.toLowerCase() };
    await prisma.membership.createMany({ data: [mara, tana].map((organisationId) => ({ userId: user.id, organisationId, role: 'OWNER' as const })) });
    await seedHiringSample(prisma, mara, monday);
    await prisma.pipelineRole.create({
      data: { organisationId: tana, title: 'Fleet Dispatcher', status: 'OPEN', openedAt: new Date('2026-11-30'), applications: { create: [1, 2].map((n) => ({ stage: 'Screen', appliedAt: new Date(`2026-12-0${n + 7}`), candidateName: 'Zawadi Okello' })) } },
    });
  });
  afterAll(async () => {
    for (const id of [mara, tana, agency]) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: consultant.id } });
  });

  const schedule = (organisationId: string, contact: string, needsApproval: boolean) =>
    saveReportSchedule(organisationId, consultant.id, 'weekly-hiring', { enabled: true, day: 1, hour: 8, timezone: 'Africa/Nairobi', recipients: [contact], needsApproval }, new Date('2026-12-08T00:00:00Z'));

  it('keeps the counts of every organisation with jobs, whatever happens to one of them', async () => {
    const earlier = new Date('2026-12-07T05:12:00Z');
    const failing = async (id: string, now?: Date) => {
      if (id === mara) throw new Error('database hiccup');
      return id === tana ? recordHiringState(id, now) : false;
    };
    expect(await hiringSnapshotsProcessor(null, earlier, failing)).toMatchObject({ kept: 1, failed: 1 });
    const own = async (id: string, now?: Date) => ([mara, tana].includes(id) ? recordHiringState(id, now) : false);
    expect(await hiringSnapshotsProcessor(null, earlier, own)).toMatchObject({ kept: 1, failed: 0 });
    // Nothing has changed an hour later. An organisation without jobs is never asked about.
    const asked: string[] = [];
    expect(await hiringSnapshotsProcessor(null, new Date('2026-12-07T06:12:00Z'), async (id, now) => { asked.push(id); return own(id, now); })).toMatchObject({ kept: 0 });
    expect(asked).toEqual(expect.arrayContaining([mara, tana]));
    expect(asked).not.toContain(agency);
  });

  it('sends each client only its own figures, under the agency’s logo', async () => {
    await schedule(mara, 'hr@mara.example', false);
    await schedule(tana, 'hr@tana.example', false);
    await reportSchedulesProcessor(null, queue, monday, send);
    expect(sent).toEqual([]);
    expect(jobs).toHaveLength(2);
    for (const data of jobs) await reportSendProcessor({ data }, send, 0, getLogo);
    expect(getLogo.mock.calls).toEqual([[LOGO], [LOGO]]);

    const to = async (address: string) => {
      const mine = sent.filter((m) => m.to.includes(address));
      expect(mine).toHaveLength(1);
      const pdf = await readPdf(mine[0]!.attachments![0]!.content);
      expect(pdf.pictures).toBe(1);
      expect(mine[0]!.html).toContain(`<img src="${LOGO}" alt="Bright Talent"`);
      expect(mine[0]!.text).toContain('Bright Talent sends you this report with Koora.');
      expect(mine[0]!.text).not.toContain('/reports/runs/');
      return { subject: mine[0]!.subject, all: [mine[0]!.subject, mine[0]!.text, mine[0]!.html, pdf.text].join('\n') };
    };
    const first = await to('hr@mara.example');
    const second = await to('hr@tana.example');
    expect([first.subject, second.subject]).toEqual(['Mara Foods: Weekly hiring report, 7–13 December 2026', 'Tana Logistics: Weekly hiring report, 7–13 December 2026']);
    expect(first.all).toContain('18 new applications came in, 5 more than the week before.');
    expect(first.all).toContain('Backend Engineer');
    expect(first.all).not.toMatch(/Tana|Fleet Dispatcher/);
    expect(second.all).toContain('2 new applications came in, 2 more than the week before.');
    expect(second.all).toContain('Fleet Dispatcher');
    expect(second.all).not.toMatch(/Mara|Backend Engineer|Zawadi|Okello/);
  });

  it('tells the reviewer which client a draft is for', async () => {
    sent = [];
    await prisma.reportRun.deleteMany({ where: { organisationId: { in: [mara, tana] } } });
    await schedule(mara, 'hr@mara.example', true);
    await schedule(tana, 'hr@tana.example', true);
    await reportSchedulesProcessor(null, queue, monday, send);
    const mine = sent.filter((m) => m.to.includes(consultant.email));
    expect(mine.map((m) => m.subject).sort()).toEqual(['Ready for review (Mara Foods): Weekly hiring report, 7–13 December 2026', 'Ready for review (Tana Logistics): Weekly hiring report, 7–13 December 2026']);
    expect(mine.every((m) => m.text.includes(m.subject.includes('Mara') ? 'Mara Foods' : 'Tana Logistics'))).toBe(true);

    // Approved, it reaches the client even when the logo cannot be read.
    const draft = await prisma.reportRun.findFirstOrThrow({ where: { organisationId: mara } });
    await approveReportRun(mara, draft.id, draft.revision, 'Consultant');
    sent = [];
    await reportSendProcessor({ data: { organisationId: mara, runId: draft.id } }, send, 0, async () => null);
    expect(sent.map((m) => m.to)).toEqual([['hr@mara.example']]);
    expect((await readPdf(sent[0]!.attachments![0]!.content)).text).toContain('Prepared by Bright Talent');
  });
});
