import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedHiringSample } from '@koora/db/src/testingSample';
import { buildReport, hasReportData, inPipelineOrder, latestCompletePeriod, listReportPeriods, parseReportPeriod, recordHiringState, shiftPeriod, type HiringReport, type ReportFigure } from '..';

describe('weeks', () => {
  // Wednesday.
  const now = new Date(2026, 11, 16, 9);

  it('starts the week on the day the organisation chose', () => {
    const last = (weekStart?: number) => latestCompletePeriod('week', now, weekStart).key;
    expect(last()).toBe('2026-12-07'); // Monday
    expect(last(7)).toBe('2026-12-06'); // Sunday
    expect(last(3)).toBe('2026-12-09'); // Wednesday: a new week began today
    expect(last(4)).toBe('2026-12-03'); // Thursday: this week runs until tonight
    expect(parseReportPeriod('week', '2026-12-07', now)).toMatchObject({ from: new Date(2026, 11, 7), to: new Date(2026, 11, 13, 23, 59, 59, 999) });
  });

  it('names a week by its dates, across months and years', () => {
    const label = (key: string) => parseReportPeriod('week', key, new Date(2027, 1, 1))!.label;
    expect(label('2026-12-07')).toBe('7–13 December 2026');
    expect(label('2026-11-30')).toBe('30 November – 6 December 2026');
    expect(label('2026-12-28')).toBe('28 December 2026 – 3 January 2027');
  });

  it('counts back in whole weeks, and refuses dates that do not exist or have not come', () => {
    expect(listReportPeriods('week', 3, now).map((p) => p.key)).toEqual(['2026-12-14', '2026-12-07', '2026-11-30']);
    expect(shiftPeriod('week', parseReportPeriod('week', '2027-01-04', new Date(2027, 1, 1))!, -1).key).toBe('2026-12-28');
    for (const bad of ['2026-12-17', '2026-02-30', '2026-13-01', '2026-12', '2026-Q4', '']) expect(parseReportPeriod('week', bad, now), bad).toBeNull();
  });
});

describe('stage order', () => {
  const order = (...names: string[]) => inPipelineOrder(names.map((stage, i) => ({ stage, count: i }))).map((s) => s.stage);

  it('runs from first to last whatever a system calls its stages', () => {
    expect(order('Offer', 'Panel', 'Interview', 'Hired', 'Assessment', 'Screen', 'Applied')).toEqual(['Applied', 'Screen', 'Assessment', 'Interview', 'Panel', 'Offer', 'Hired']);
    expect(order('Reference Check', 'Final Interview', 'Phone Screen', 'Application Review', '2nd interview', '1st interview', 'Take Home Test')).toEqual([
      'Application Review', 'Phone Screen', 'Take Home Test', '1st interview', '2nd interview', 'Final Interview', 'Reference Check',
    ]);
  });

  it('puts stages it does not know last, the largest first', () => {
    expect(order('Limbo', 'Applied', 'Talent pool')).toEqual(['Applied', 'Talent pool', 'Limbo']);
  });
});

describe.skipIf(!hasTestDatabase)('the weekly hiring report on the sample workbook', () => {
  let org = '';
  let other = '';
  // Monday 14 December 2026, 08:15 in Nairobi.
  const at = new Date('2026-12-14T05:15:00Z');
  const week = (key: string) => parseReportPeriod('week', key, new Date(2027, 1, 1))!;
  const build = (key: string, when = at, id = org) => buildReport(id, 'weekly-hiring', week(key), when, when);
  const pair = (report: HiringReport, key: ReportFigure['key']) => {
    const f = report.figures.find((x) => x.key === key)!;
    return [f.value, f.previous];
  };

  beforeEach(async () => {
    org = (await createTestOrg(prisma, 'Weekly hiring')).id;
    other = (await createTestOrg(prisma, 'Another client')).id;
  });
  afterEach(async () => {
    for (const id of [org, other]) await deleteTestOrg(prisma, id);
  });

  it('gives the figures the sheet gives, next to the week before', async () => {
    await seedHiringSample(prisma, org, at);
    const report = await build('2026-12-07');
    expect(pair(report, 'newApplications')).toEqual([18, 13]);
    expect(pair(report, 'openRoles')[0]).toBe(6);
    expect(report.hiring.openPositions).toBe(9);
    expect(pair(report, 'activeCandidates')[0]).toBe(33);
    expect(pair(report, 'rolesWithoutCandidates')[0]).toBe(2);
    expect(report.hiring.stages!.map((s) => [s.stage, s.count])).toEqual([['Applied', 17], ['Screen', 8], ['Assessment', 2], ['Interview', 5], ['Panel', 1]]);
    // A week that starts on Sunday takes in the 6th and leaves out the 13th.
    expect(pair(await build('2026-12-06'), 'newApplications')).toEqual([19, 15]);

    // Offers and filled roles, in the weeks the sheet has them.
    const offers = async (key: string) => {
      const r = await build(key);
      return [pair(r, 'offersMade'), pair(r, 'offersAccepted'), pair(r, 'rolesFilled')];
    };
    expect(await offers('2026-06-29')).toEqual([[2, 0], [0, 1], [0, 1]]);
    expect(await offers('2026-07-13')).toEqual([[0, 0], [1, 0], [1, 0]]);
  });

  it('lists open roles, those without candidates first, and names nobody', async () => {
    await seedHiringSample(prisma, org, at);
    const report = await build('2026-12-07');
    expect(report.hiring.roles!.map((r) => [r.title, r.department, r.positions, r.daysOpen, r.newApplications, r.active])).toEqual([
      ['Backend Engineer', 'Engineering', 1, 91, 0, 0],
      ['Customer Success Specialist', 'Customer Success', 3, 70, 0, 0],
      ['Product Designer', 'Product', 1, 55, 0, 3],
      ['Data Analyst', 'Finance', 1, 42, 0, 3],
      ['Sales Development Rep', 'Sales', 2, 28, 6, 15],
      ['Marketing Intern', 'Marketing', 1, 13, 12, 12],
    ]);
    const role = await prisma.pipelineRole.findFirstOrThrow({ where: { organisationId: org, status: 'OPEN' } });
    await prisma.application.create({ data: { pipelineRoleId: role.id, stage: 'Screen', candidateName: 'Zawadi Okello', candidateEmail: 'zawadi@example.com', candidateExternalId: 'CAN-SECRET', appliedAt: at } });
    expect(JSON.stringify(await build('2026-12-07'))).not.toMatch(/Zawadi|Okello|example\.com|CAN-/);
  });

  it('counts only its own organisation', async () => {
    await seedHiringSample(prisma, org, at);
    await seedHiringSample(prisma, other, at);
    const before = await build('2026-12-07');
    await prisma.pipelineRole.create({ data: { organisationId: other, title: 'Secret role', status: 'OPEN', openedAt: at, applications: { create: { stage: 'Applied', appliedAt: new Date('2026-12-08') } } } });
    await recordHiringState(other, new Date('2026-12-05T00:00:00Z'));
    expect(await build('2026-12-07')).toEqual(before);
    expect(pair(await build('2026-12-07', at, other), 'openRoles')).toEqual([7, 7]);
  });

  it('compares open roles and stages with what they were a week earlier', async () => {
    await seedHiringSample(prisma, org, at);
    expect(await recordHiringState(org, new Date('2026-12-07T05:12:00Z'))).toBe(true);
    // Nothing changed, so nothing is written.
    expect(await recordHiringState(org, new Date('2026-12-07T06:12:00Z'))).toBe(false);

    await prisma.pipelineRole.updateMany({ where: { organisationId: org, title: 'Backend Engineer' }, data: { status: 'ON_HOLD' } });
    const moved = await prisma.application.findMany({ where: { pipelineRole: { organisationId: org }, status: 'ACTIVE', stage: 'Applied' }, take: 2, select: { id: true } });
    await prisma.application.updateMany({ where: { id: { in: moved.map((m) => m.id) } }, data: { stage: 'Screen' } });
    await prisma.application.updateMany({ where: { pipelineRole: { organisationId: org }, status: 'ACTIVE', stage: 'Panel' }, data: { status: 'REJECTED' } });
    expect(await recordHiringState(org, new Date('2026-12-09T10:12:00Z'))).toBe(true);

    const monday = await build('2026-12-07');
    expect(pair(monday, 'openRoles')).toEqual([5, 6]);
    expect(pair(monday, 'rolesWithoutCandidates')).toEqual([1, 2]);
    expect(pair(monday, 'activeCandidates')).toEqual([32, 33]);
    // A stage nobody is at any more still shows what left it.
    expect(monday.hiring.stages).toEqual([
      { stage: 'Applied', count: 15, previous: 17 }, { stage: 'Screen', count: 10, previous: 8 }, { stage: 'Assessment', count: 2, previous: 2 },
      { stage: 'Interview', count: 5, previous: 5 }, { stage: 'Panel', count: 0, previous: 1 },
    ]);
    expect(monday.hiring.comparedAt).toEqual(new Date('2026-12-07T05:15:00Z'));
    expect(monday.notes).toEqual(['25 applications have no applied date, so they are not counted as new in any week.']);

    // Two weeks later the same week is described by what was kept at its end, without the list of roles.
    const later = new Date('2026-12-28T05:15:00Z');
    const past = await build('2026-12-14', later);
    expect([pair(past, 'openRoles'), past.hiring.roles]).toEqual([[5, 5], null]);
    const first = await build('2026-12-07', later);
    expect(pair(first, 'openRoles')).toEqual([5, null]);
    expect(first.notes[0]).toBe('Koora began keeping open roles and candidates on 7 December 2026, so there is nothing from a week earlier to compare them with yet.');
    const unknown = await build('2026-11-30', later);
    expect([pair(unknown, 'openRoles'), unknown.hiring.stages]).toEqual([[null, null], null]);
    expect(unknown.notes[0]).toBe('Open roles and candidates are left out of this week. Koora began keeping them on 7 December 2026.');
  });

  it('says what is missing instead of showing zero', async () => {
    expect(await hasReportData(org, 'weekly-hiring')).toBe(false);
    await prisma.pipelineRole.createMany({ data: [{ organisationId: org, title: 'Cook', status: 'OPEN' }, { organisationId: org, title: 'Driver', status: 'FILLED' }] });
    expect(await hasReportData(org, 'weekly-hiring')).toBe(true);
    expect(await hasReportData(org, 'monthly-workforce')).toBe(false);

    const report = await build('2026-12-07');
    expect(report.figures.map((f) => [f.key, f.value])).toEqual([
      ['openRoles', 1], ['newApplications', null], ['activeCandidates', null], ['rolesWithoutCandidates', null], ['offersMade', null], ['offersAccepted', null], ['rolesFilled', 0],
    ]);
    expect(report.hiring).toMatchObject({ stages: null, comparedAt: null, roles: [{ title: 'Cook', daysOpen: null, newApplications: null, active: null }] });
    expect(report.notes).toEqual([
      'There are no applications in Koora yet, so new applications and candidates are left out.',
      'There are no offers in Koora yet, so offers are left out.',
      'Koora began keeping open roles and candidates on 14 December 2026, so there is nothing from a week earlier to compare them with yet.',
      '1 filled role has no filled date, so it is not counted as filled in any week.',
    ]);
  });

  it('warns when the data was last read before the week was over, and about candidates on closed roles', async () => {
    await seedHiringSample(prisma, org, new Date('2026-12-10T02:00:00Z'));
    await prisma.pipelineRole.updateMany({ where: { organisationId: org, title: 'Product Designer', status: 'OPEN' }, data: { status: 'FILLED', filledAt: new Date('2026-12-11') } });
    const report = await build('2026-12-07');
    expect(report.notes[0]).toBe('The hiring data was last read on 10 December 2026, so anything that happened after that is missing.');
    expect(report.notes).toContain('3 applications are still marked active on roles that are filled, closed or on hold. They are not counted as active candidates.');
    expect(pair(report, 'rolesFilled')).toEqual([1, 0]);
    // Read on the week's last day: near enough.
    await prisma.dataSource.updateMany({ where: { organisationId: org }, data: { lastSyncedAt: new Date('2026-12-13T02:00:00Z') } });
    expect((await build('2026-12-07')).notes.join()).not.toContain('last read');
  });

  it('does not call it zero when applications were not in Koora a week earlier', async () => {
    const role = await prisma.pipelineRole.create({ data: { organisationId: org, title: 'Cook', status: 'OPEN' } });
    await recordHiringState(org, new Date('2026-12-07T05:12:00Z'));
    await prisma.application.create({ data: { pipelineRoleId: role.id, stage: 'Screen', appliedAt: new Date('2026-12-09') } });
    const report = await build('2026-12-07');
    expect([pair(report, 'openRoles'), pair(report, 'activeCandidates'), pair(report, 'rolesWithoutCandidates')]).toEqual([[1, 1], [1, null], [0, null]]);
    expect(report.hiring.stages).toEqual([{ stage: 'Screen', count: 1, previous: null }]);
  });

  it('marks a week that is still running', async () => {
    await seedHiringSample(prisma, org, at);
    const report = await build('2026-12-07', new Date('2026-12-08T09:00:00Z'));
    expect(report.inProgress).toBe(true);
    // Nine on the 7th and two on the 8th so far, next to the whole week before.
    expect(pair(report, 'newApplications')).toEqual([11, 13]);
  });
});
