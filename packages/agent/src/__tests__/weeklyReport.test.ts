import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedHiringSample } from '@koora/db/src/testingSample';
import { buildReport, parseReportPeriod, recordHiringState, type HiringReport } from '@koora/analytics';

const { ai } = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock('@platform/ai', async (original) => ({ ...(await original<object>()), callWithFallback: ai }));

import { commentaryFacts, draftCommentary, numbersCheckOut, ruleCommentary } from '../reportCommentary';
import { renderReportPdf, reportFileName } from '../reportPdf';
import { createReportDraft, createScheduledRun, findReportElsewhere, getReportRun, getReportSchedule, nextReportTime, saveReportSchedule, scheduledPeriod, updateReportDraft } from '../reports';
import { readPdf, TINY_PNG } from '../testingPdf';

const KEY = 'weekly-hiring' as const;

describe('weekly report times', () => {
  const at = (day: number, from: string, timezone = 'Africa/Nairobi', hour = 8) => nextReportTime('week', { day, hour, timezone }, new Date(from)).toISOString();

  it('runs on the chosen weekday at the local hour, today if it is still to come', () => {
    expect(at(1, '2026-12-13T20:00:00Z')).toBe('2026-12-14T05:00:00.000Z'); // Sunday evening
    expect(at(1, '2026-12-14T04:59:00Z')).toBe('2026-12-14T05:00:00.000Z');
    expect(at(1, '2026-12-14T05:00:00Z')).toBe('2026-12-21T05:00:00.000Z');
    expect(at(7, '2026-12-14T05:00:00Z')).toBe('2026-12-20T05:00:00.000Z');
    // Sunday 23:00 UTC is already Monday in Auckland, past 08:00.
    expect(at(1, '2026-12-13T23:00:00Z', 'Pacific/Auckland')).toBe('2026-12-20T19:00:00.000Z');
  });

  it('keeps the local hour across a clock change', () => {
    expect(at(1, '2026-03-24T00:00:00Z', 'Europe/London')).toBe('2026-03-30T07:00:00.000Z');
  });

  it('covers the last week that has ended where the schedule lives', () => {
    const monday = new Date('2026-12-14T05:15:00Z');
    expect(scheduledPeriod(KEY, 'Africa/Nairobi', monday).key).toBe('2026-12-07');
    expect(scheduledPeriod(KEY, 'Africa/Nairobi', monday, 7).key).toBe('2026-12-06');
    // Sunday 21:30 UTC: the week is over in Nairobi, not in London.
    const sunday = new Date('2026-12-13T21:30:00Z');
    expect(scheduledPeriod(KEY, 'Africa/Nairobi', sunday).key).toBe('2026-12-07');
    expect(scheduledPeriod(KEY, 'Europe/London', sunday).key).toBe('2026-11-30');
  });
});

describe.skipIf(!hasTestDatabase)('the weekly hiring report, prepared', () => {
  let agency = '';
  let client = '';
  let other = '';
  let consultant = { id: '' };
  let outsider = { id: '' };
  // Monday 14 December 2026, 08:15 in Nairobi.
  const monday = new Date('2026-12-14T05:15:00Z');
  const clock = new Date(2026, 11, 14, 8, 15);
  const week = parseReportPeriod('week', '2026-12-07', clock)!;
  const build = () => buildReport(client, KEY, week, clock, monday);

  beforeAll(async () => {
    agency = (await createTestOrg(prisma, 'Bright Talent')).id;
    client = (await createTestOrg(prisma, 'Mara Foods')).id;
    other = (await createTestOrg(prisma, 'Empty client')).id;
    await prisma.organisation.update({ where: { id: agency }, data: { name: 'Bright Talent', brandLogoUrl: 'https://bright.example/logo.png' } });
    await prisma.organisation.updateMany({ where: { id: { in: [client, other] } }, data: { managedByOrganisationId: agency } });
    consultant = await createTestUser(prisma, { organisationId: agency, role: 'OWNER' });
    outsider = await createTestUser(prisma, { organisationId: other, role: 'OWNER' });
    await seedHiringSample(prisma, client, monday);
    // A week earlier one more role was open.
    const extra = await prisma.pipelineRole.create({ data: { organisationId: client, title: 'Accountant', status: 'OPEN', openedAt: new Date('2026-11-01') } });
    await recordHiringState(client, new Date('2026-12-07T05:12:00Z'));
    await prisma.pipelineRole.delete({ where: { id: extra.id } });
  });
  beforeEach(async () => {
    ai.mockReset().mockRejectedValue(new Error('no AI in tests'));
    await prisma.reportRun.deleteMany({ where: { organisationId: { in: [client, other] } } });
    await prisma.reportSchedule.deleteMany({ where: { organisationId: { in: [client, other] } } });
  });
  afterAll(async () => {
    for (const id of [client, other, agency]) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: { in: [consultant.id, outsider.id] } } });
  });

  it('writes a plain draft from the figures', async () => {
    const report = await build();
    const rules = ruleCommentary(report);
    expect(rules.summary).toBe(
      '6 roles are open, 1 fewer than a week earlier, with 9 positions to fill. 18 new applications came in, 5 more than the week before. ' +
        '33 candidates are active, the same as a week earlier. No offers were made or accepted. 2 open roles have no active candidates.',
    );
    expect(rules.notes).toEqual({
      stages: 'Applied has the most active candidates, 17 of 33. 1 candidate is furthest along, at Panel.',
      roles: 'Backend Engineer and Customer Success Specialist have no active candidates.',
    });
    expect(numbersCheckOut([rules.summary, ...Object.values(rules.notes)].join('\n'), commentaryFacts(report, rules))).toBe(true);
  });

  it('words an empty week and a past week without guessing', () => {
    const figure = (key: string, value: number | null, previous: number | null = null, moment = false) => ({ key, label: key, format: 'number', value, previous, moment, formula: '' });
    const say = (values: Array<number | null>, hiring: object) =>
      ruleCommentary({
        key: KEY, figures: ['openRoles', 'newApplications', 'activeCandidates', 'rolesWithoutCandidates', 'offersMade', 'offersAccepted', 'rolesFilled'].map((k, i) => figure(k, values[i]!)), hiring,
      } as unknown as HiringReport);
    expect(say([0, 0, 0, 0, 1, 0, 1], { openPositions: 0, stages: [], roles: [] })).toMatchObject({
      summary: 'No roles are open. No new applications came in. 1 offer was made and 0 accepted. 1 role was filled.', notes: { stages: 'No candidates are active on the open roles.', roles: '' },
    });
    expect(say([null, 4, null, null, null, null, 0], { openPositions: null, stages: null, roles: null })).toMatchObject({ summary: '4 new applications came in.', notes: { stages: '', roles: '' } });
    const titles = ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title, active: 0 }));
    expect(say([5, null, null, 5, null, null, 0], { openPositions: 5, stages: null, roles: titles }).notes.roles).toBe('A, B and 3 more have no active candidates.');
  });

  it('sends the AI totals and job titles, never a person, and checks what comes back', async () => {
    const role = await prisma.pipelineRole.findFirstOrThrow({ where: { organisationId: client, title: 'Data Analyst' } });
    const person = await prisma.application.create({ data: { pipelineRoleId: role.id, stage: 'Screen', status: 'REJECTED', candidateName: 'Zawadi Okello', candidateEmail: 'zawadi@example.com' } });
    try {
      const report = await build();
      const sent: string[] = [];
      const reply = (over: object) => async (facts: string, system: string) => {
        sent.push(facts, system);
        return JSON.stringify({ summary: 'There are 6 open roles.', stages: '', roles: '', ...over });
      };
      expect(await draftCommentary(client, report, reply({}))).toEqual({ summary: 'There are 6 open roles.', notes: { stages: '', roles: '' }, source: 'ai' });
      expect((await draftCommentary(client, report, reply({ summary: 'There are 61 open roles.' }))).source).toBe('rules');
      // The other reports' sections are not what was asked for.
      expect((await draftCommentary(client, report, reply({ stages: undefined, trend: '' }))).source).toBe('rules');
      expect(sent[1]).toContain('"stages": "1 or 2 sentences", "roles": "1 or 2 sentences"');
      expect(sent[0]).toContain('- Applied: 17; 17');
      expect(sent.join()).not.toMatch(/Zawadi|Okello|example\.com/);
    } finally {
      await prisma.application.delete({ where: { id: person.id } });
    }
  });

  it('offers the day the week starts on, and only days of the week', async () => {
    expect((await getReportSchedule(client, KEY)).day).toBe(1);
    await prisma.organisation.update({ where: { id: client }, data: { weekStart: 7 } });
    try {
      expect((await getReportSchedule(client, KEY)).day).toBe(7);
      expect((await getReportSchedule(client, 'monthly-workforce')).day).toBe(3);
      const save = (day: number) => saveReportSchedule(client, consultant.id, KEY, { enabled: true, day, hour: 8, timezone: 'Africa/Nairobi', recipients: ['hm@example.com'], needsApproval: false }, new Date('2026-12-12T00:00:00Z'));
      await expect(save(8)).rejects.toThrow('day of the week');
      expect((await save(1)).nextRunAt).toBe('2026-12-14T05:00:00.000Z');
      const row = await prisma.reportSchedule.findFirstOrThrow({ where: { organisationId: client } });
      const { run, created } = await createScheduledRun(row, monday);
      expect([created, run.periodKey, run.periodLabel, run.status]).toEqual([true, '2026-12-06', '6–12 December 2026', 'APPROVED']);
      expect((await createScheduledRun(row, monday)).created).toBe(false);
    } finally {
      await prisma.organisation.update({ where: { id: client }, data: { weekStart: 1 } });
    }
  });

  it('follows the organisation’s clock when prepared by hand', async () => {
    // Monday 00:30 in Nairobi is still Sunday on the server.
    const draft = await createReportDraft(client, KEY, '2026-12-14', new Date('2026-12-13T21:30:00Z'));
    expect((await getReportRun(client, draft.id))!.report.inProgress).toBe(true);
    await expect(createReportDraft(client, KEY, '2026-12-21', monday)).rejects.toThrow('has started');
    await expect(createReportDraft(other, KEY, '2026-12-07', monday)).rejects.toThrow('There are no jobs yet');
  });

  it('freezes the figures, their dates and the agency, and keeps notes for its own sections only', async () => {
    const draft = await createReportDraft(client, KEY, '2026-12-07', monday);
    await prisma.organisation.update({ where: { id: agency }, data: { name: 'Renamed' } });
    try {
      const { report } = (await getReportRun(client, draft.id))!;
      expect(report.agency).toEqual({ name: 'Bright Talent', logoUrl: 'https://bright.example/logo.png' });
      expect((report as unknown as HiringReport).hiring).toMatchObject({ countedAt: clock, comparedAt: new Date(2026, 11, 7, 8, 15), openPositions: 9 });
    } finally {
      await prisma.organisation.update({ where: { id: agency }, data: { name: 'Bright Talent' } });
    }
    const edited = await updateReportDraft(client, draft.id, draft.revision, { notes: { roles: 'We paused two.', trend: 'Not in this report' } });
    expect(edited.commentary.notes).toEqual({ stages: draft.commentary.notes.stages, roles: 'We paused two.' });
  });

  it('finds the organisation a link belongs to, for those who may read it there', async () => {
    const draft = await createReportDraft(client, KEY, '2026-12-07', monday);
    const find = (userId: string) => findReportElsewhere(userId, draft.id);
    expect(await find(consultant.id)).toBeNull();
    await prisma.membership.create({ data: { userId: consultant.id, organisationId: client, role: 'MEMBER' } });
    // A Member reads it once it is sent, an Admin before that, and nobody else ever.
    expect(await find(consultant.id)).toBeNull();
    await prisma.membership.updateMany({ where: { userId: consultant.id, organisationId: client }, data: { role: 'ADMIN' } });
    expect(await find(consultant.id)).toMatchObject({ organisationId: client });
    await prisma.reportRun.update({ where: { id: draft.id }, data: { status: 'SENT' } });
    await prisma.membership.updateMany({ where: { userId: consultant.id, organisationId: client }, data: { role: 'VIEWER' } });
    expect(await find(consultant.id)).toMatchObject({ organisationId: client });
    expect(await find(outsider.id)).toBeNull();
    expect(await findReportElsewhere(consultant.id, 'nope')).toBeNull();
  });

  it('draws the PDF: the agency on top, the figures, the stages and the open roles', async () => {
    const draft = await createReportDraft(client, KEY, '2026-12-07', monday);
    const { run, report } = (await getReportRun(client, draft.id))!;
    const { text, pictures } = await readPdf(await renderReportPdf('Mara Foods', run, report, TINY_PNG));
    const lines = text.split('\n');
    expect(lines.slice(0, 2)).toEqual(['Prepared by Bright Talent', 'MARA FOODS']);
    expect(pictures).toBe(1);
    for (const [label, ...next] of [['Open roles', '6', '9 positions', '7 a week earlier'], ['New applications', '18', '13 the week before'], ['Applied', '17', '17'], ['Panel', '1', '1'], ['Backend Engineer', 'Engineering', '1', '91', '0', '0'], ['Marketing Intern', 'Marketing', '1', '13', '12', '12']]) {
      expect(lines, label).toEqual(expect.arrayContaining([label]));
      expect(lines.slice(lines.indexOf(label!) + 1, lines.indexOf(label!) + 1 + next.length), label).toEqual(next);
    }
    expect(text).toContain('Active applications for open roles on 14 December 2026, and on 7 December 2026.');
    expect(reportFileName(run)).toBe('weekly-hiring-2026-12-07.pdf');

    // A logo a PDF cannot hold leaves the name, and a hidden section stays out.
    const plain = await readPdf(await renderReportPdf('Mara Foods', { ...run, hiddenSections: ['roles'] }, report, Buffer.from('<svg/>')));
    expect(plain.pictures).toBe(0);
    expect(plain.text).toContain('Prepared by Bright Talent');
    expect(plain.text).not.toContain('Marketing Intern');
    const own = await readPdf(await renderReportPdf('Mara Foods', run, { ...report, agency: null }));
    expect(own.text).not.toContain('Prepared by');
  });
});
