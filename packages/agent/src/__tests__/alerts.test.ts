import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '@prisma/client';
import { addMembership, prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedHiringSample, seedPeopleSample } from '@koora/db/src/testingSample';
import { CUSTOM_CARD_PRESETS, METRIC_FIELDS, getMetricFields, purposedDatasets, watchFields, type Finding, type MetricConfig, type Watch } from '@koora/analytics';
import { planCard } from '../alertCards';
import {
  alertEmails,
  alertRecords,
  alertStates,
  alertsEmailed,
  checkAlerts,
  claimDueChecks,
  countNewAlerts,
  findAlertElsewhere,
  isMuted,
  listAlerts,
  markAlertsSeen,
  muteAlert,
  muteCard,
  setAlertEmails,
  setAlertSensitivity,
  unmute,
  type AlertCard,
  type AlertPerson,
} from '../alerts';
import { wordAlert } from '../alertWords';
import { cardSetFor, journeySet } from '../cardSets';
import { nextDailyTime } from '../reports';
import { WIDGET_LIST, makeDefaultLayout, type WidgetConfig, type WidgetInstance } from '../widgets';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
/** 05:20 in Nairobi, when the nightly check runs. */
const morning = (iso: string) => new Date(`${iso}T02:20:00.000Z`);
let widgets = 0;
const card = (widgetType: string, config: WidgetConfig = {}): WidgetInstance => ({ id: `w${++widgets}`, widgetType, x: 0, y: 0, w: 3, h: 2, config });
const custom = (title: string, metric: Partial<MetricConfig> & { field: string }) => card('custom-card', { title, metricConfig: { aggregation: 'count', filters: [], rateFilters: [], ...metric } });

describe('what each card is followed by', () => {
  const fields = watchFields(METRIC_FIELDS);

  it('can follow every built-in card and every preset', () => {
    const cards = [...WIDGET_LIST.map((w) => card(w.id)), ...Object.keys(CUSTOM_CARD_PRESETS).map((metricKey) => card('custom-card', { metricKey }))];
    for (const c of cards) expect(planCard(c, fields), `${c.widgetType} ${c.config.metricKey ?? ''}`).toMatchObject({ ok: true });
  });

  it('mutes attrition with every card about it, and headcount on its own', () => {
    const keys = (c: WidgetInstance) => (planCard(c, fields) as { muteKeys: string[] }).muteKeys;
    expect(keys(card('kpi-attrition'))).toEqual(['leavers']);
    expect(keys(card('chart-hires-vs-attrition'))).toEqual(['hires', 'leavers']);
    expect(keys(card('kpi-headcount'))).toEqual(['now:hires+leavers']);
    expect(keys(card('chart-location-breakdown'))).toEqual(keys(card('kpi-headcount')));
  });

  it('says why a card it does not know, or a broken one, is left out', () => {
    expect(planCard(card('chart-of-the-past'), fields)).toMatchObject({ ok: false });
    expect(planCard(custom('Gone', { field: 'employee.attr.gone' }), fields)).toMatchObject({ ok: false, reason: expect.stringContaining('fixed first') });
  });

  it('lets cards about the number decide whether an alert is muted', () => {
    const at = (direct: boolean, mute: string): AlertCard => ({ layoutId: 'l', widgetId: 'w', title: 'Card', direct, overTime: false, mute });
    const [attrition, headcount] = [at(true, 'leavers'), at(false, 'now:hires+leavers')];
    expect(isMuted([attrition, headcount], new Set(['now:hires+leavers']))).toBe(false);
    expect(isMuted([attrition, headcount], new Set(['leavers']))).toBe(true);
    expect(isMuted([headcount], new Set(['leavers']))).toBe(false);
    expect(isMuted([headcount], new Set(['now:hires+leavers']))).toBe(true);
    expect(isMuted([], new Set(['leavers']))).toBe(false);
  });
});

describe('the words of an alert', () => {
  const fields = watchFields(METRIC_FIELDS);
  const LEAVERS: Watch = { key: 'leavers', model: 'employee', event: 'leavers', figure: 'count', field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [], dateField: 'employee.endDate' };
  const december = 2026 * 12 + 11;
  const finding = (over: Partial<Finding> = {}): Finding => ({
    watch: LEAVERS, group: { field: 'employee.department', value: 'Engineering' }, month: december, soFar: false, value: 3, people: 14, covers: 14, ids: [], echo: false,
    verdict: { direction: 'high', chance: 1 / 7234, former: 1, usual: 0, compared: 12 },
    months: [{ month: december - 1, value: 1 }, { month: december, value: 3 }], ...over,
  });
  const words = (over?: Partial<Finding>, name = 'Attrition Rate') => wordAlert(finding(over), name, 1 / 500, fields);

  it('says what happened, what was usual and how it was decided', () => {
    expect(words()).toMatchObject({
      title: '3 people left Engineering in December 2026',
      detail: 'In the 12 months before, never more than 1 in a month, and usually none. Engineering had 14 people when the month began.',
      why: 'If nothing had changed, about 1 month in 7,200 would look like this. Koora raises an alert when it is fewer than 1 in 500.',
      source: 'Number of employees where Department is Engineering, with an end date in December 2026.',
      months: [{ month: '2026-11', value: 1 }, { month: '2026-12', value: 3 }],
    });
  });

  it('fits everyone, a place, a level, and a month that is not over', () => {
    const title = (over: Partial<Finding>) => words(over).title;
    expect(words({ group: null, people: 45 })).toMatchObject({ title: '3 people left in December 2026', detail: expect.stringContaining('There were 45 people when the month began.') });
    expect(title({ group: { field: 'employee.location', value: 'Nairobi' } })).toBe('3 people in Nairobi left in December 2026');
    expect(title({ group: { field: 'employee.employmentType', value: 'FULL_TIME' } })).toBe('3 people left in December 2026 (Employment type: Full time)');
    expect(title({ soFar: true, month: december + 1 })).toBe('3 people have left Engineering so far in January 2027');
  });

  it('fits a quiet month, and roles, offers and applications', () => {
    const HIRES: Watch = { ...LEAVERS, key: 'hires', event: 'hires', dateField: 'employee.startDate' };
    const low = { direction: 'low' as const, chance: 1 / 900, former: 6, usual: 8, compared: 12 };
    expect(words({ watch: HIRES, value: 0, verdict: low })).toMatchObject({ title: 'Nobody joined Engineering in December 2026', detail: expect.stringContaining('never fewer than 6 in a month, and usually about 8.') });
    const of = (model: Watch['model'], dateField: string): Partial<Finding> => ({ watch: { key: 'x', model, figure: 'count', field: `${model}.count`, aggregation: 'count', filters: [], rateFilters: [], dateField }, people: undefined });
    expect(words({ ...of('pipelineRole', 'pipelineRole.openedAt'), group: { field: 'pipelineRole.department', value: 'Sales' }, value: 5 })).toMatchObject({ title: '5 roles were opened in Sales in December 2026', detail: 'In the 12 months before, never more than 1 in a month, and usually none.' });
    expect(words({ ...of('application', 'application.appliedAt'), group: null, value: 1, verdict: low }).title).toBe('1 application came in in December 2026');
    expect(words({ ...of('offer', 'offer.extendedAt'), group: null, value: 1, verdict: low }).title).toBe('1 offer was made in December 2026');
  });

  it('names the card when it counts only some of them, or something of its own', () => {
    const filters = [{ field: 'employee.employmentType', operator: 'equals' as const, value: 'CONTRACTOR' }];
    expect(words({ watch: { ...LEAVERS, filters }, group: null, people: 12 }, 'Contractors leaving')).toMatchObject({
      title: 'Contractors leaving: 3 people left in December 2026',
      detail: expect.stringContaining('This card counted 12 people when the month began.'),
      source: 'Number of employees where Employment type is Contractor, with an end date in December 2026.',
    });
    const share: Watch = { ...CUSTOM_CARD_PRESETS['offer-acceptance-rate']!.config, key: 'x', model: 'offer', figure: 'level', dateField: 'offer.extendedAt' };
    expect(words({ watch: share, group: null, people: undefined, value: 31.25, verdict: { direction: 'low', chance: 1e-7, former: 72, usual: 80, compared: 12 } }, 'Offer Acceptance Rate')).toMatchObject({
      title: 'Offer Acceptance Rate: 31.25% in December 2026',
      detail: 'In the 12 months before, never below 72%, and usually about 80%.',
      why: expect.stringContaining('fewer than 1 month in 100,000'),
      source: 'Share of offers for which Offer status is Accepted, with an offer extended date in December 2026.',
      format: 'percent',
    });
  });

  it('runs at the same hour of every day where the organisation is', () => {
    const next = (from: string, timezone: string) => nextDailyTime(timezone, 5, new Date(from)).toISOString();
    expect(next('2027-01-02T01:59:00Z', 'Africa/Nairobi')).toBe('2027-01-02T02:00:00.000Z');
    expect(next('2027-01-02T02:00:00Z', 'Africa/Nairobi')).toBe('2027-01-03T02:00:00.000Z');
    expect(next('2026-03-28T12:00:00Z', 'Europe/London')).toBe('2026-03-29T04:00:00.000Z');
  });
});

describe.skipIf(!hasTestDatabase)('the nightly check', () => {
  let orgId = '';
  let owner: AlertPerson;
  let member: AlertPerson;
  let layoutId = '';
  const person = async (role: Role): Promise<AlertPerson> => {
    const user = await createTestUser(prisma, { organisationId: orgId, role });
    return { id: user.id, organisationId: orgId, role };
  };
  const draw = (cards: WidgetInstance[]) => prisma.dashboardLayout.update({ where: { id: layoutId }, data: { layoutConfig: { widgets: cards } as object } });
  const leave = async (dates: string[], department = 'Engineering') => {
    const staying = await prisma.employee.findMany({ where: { organisationId: orgId, department, status: 'ACTIVE' }, orderBy: { externalId: 'asc' }, take: dates.length });
    for (const [i, e] of staying.entries()) await prisma.employee.update({ where: { id: e.id }, data: { status: 'INACTIVE', endDate: day(dates[i]!) } });
    return staying.map((e) => e.id);
  };
  const titles = async (who = owner) => (await listAlerts(who)).alerts.map((a) => a.title);
  const THREE = ['2026-12-04', '2026-12-18', '2026-12-31'];

  beforeEach(async () => {
    orgId = (await createTestOrg(prisma, 'Alerts Org')).id;
    await seedPeopleSample(prisma, orgId);
    [owner, member] = [await person('OWNER'), await person('MEMBER')];
    layoutId = (await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: owner.id, name: 'People', layoutConfig: makeDefaultLayout() as object } })).id;
  });
  afterEach(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('tells of three more Engineering leavers the next morning, once', async () => {
    await checkAlerts(orgId, morning('2027-01-01'));
    expect(await titles()).toEqual([]);

    await leave(THREE);
    const check = await checkAlerts(orgId, morning('2027-01-02'));
    expect(check.leftOut).toEqual([{ title: 'Offer Acceptance Rate', reason: expect.stringContaining('12 earlier months') }, { title: 'Hiring Pipeline', reason: expect.stringContaining('a year') }]);
    const { alerts } = await listAlerts(owner);
    expect(alerts).toMatchObject([
      {
        title: '3 people left Engineering in December 2026',
        detail: 'In the 12 months before, never more than 1 in a month, and usually none. Engineering had 14 people when the month began.',
        group: { field: 'employee.department', value: 'Engineering' },
        isNew: true, muted: false, cleared: false,
      },
    ]);
    // The attrition card comes first, then the cards that only move with it, those by department before the others.
    expect(alerts[0]!.cards.map((c) => [c.title, c.direct, c.dashboard])).toEqual([['Attrition Rate', true, 'People'], ['Department Breakdown', false, 'People'], ['Total Headcount', false, 'People'], ['Headcount Trend', false, 'People']]);

    // Another night, another look: still one alert, and nothing new about it.
    await checkAlerts(orgId, morning('2027-01-03'));
    expect((await listAlerts(owner)).alerts.map((a) => [a.id, a.raisedAt])).toEqual(alerts.map((a) => [a.id, a.raisedAt]));
    // A fourth leaver changes its words.
    await leave(['2026-12-30']);
    await checkAlerts(orgId, morning('2027-01-04'));
    expect((await listAlerts(owner)).alerts).toMatchObject([{ id: alerts[0]!.id, title: '4 people left Engineering in December 2026' }]);
  });

  it('lists the people behind it for an Owner, and clears it when the data is corrected', async () => {
    const ids = await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    const { id } = (await listAlerts(owner)).alerts[0]!;
    const { total, rows } = await alertRecords(orgId, id, morning('2027-01-02'));
    expect([total, rows.map((r) => r.id)]).toEqual([3, ids]);

    await prisma.employee.updateMany({ where: { id: { in: ids } }, data: { status: 'ACTIVE', endDate: null } });
    await checkAlerts(orgId, morning('2027-01-03'));
    expect(await titles()).toEqual([]);
    expect(await countNewAlerts(owner)).toBe(0);
    // A link from an email still opens it, and says so.
    expect((await listAlerts(owner, id)).alerts).toMatchObject([{ id, cleared: true }]);
    // If it was right after all, the same alert is back.
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-04'));
    expect((await listAlerts(owner)).alerts).toMatchObject([{ id, cleared: false }]);
  });

  it('is one event, however many cards count the same people', async () => {
    const engineering = [{ field: 'employee.department', operator: 'equals' as const, value: 'Engineering' }];
    const only = custom('Engineering leavers', { field: 'employee.count', dateField: 'employee.endDate', filters: engineering });
    await draw([only]);
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    expect(await titles()).toEqual(['Engineering leavers: 3 people left in December 2026']);
    const { id } = (await listAlerts(owner)).alerts[0]!;

    await draw([only, card('kpi-attrition')]);
    await checkAlerts(orgId, morning('2027-01-03'));
    const { alerts } = await listAlerts(owner);
    expect(alerts).toMatchObject([{ id, title: '3 people left Engineering in December 2026' }]);
    expect(alerts[0]!.cards.map((c) => c.title)).toEqual(['Attrition Rate', 'Engineering leavers']);
  });

  it('keeps what was raised when its card is removed, without the link', async () => {
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    await draw([card('table-open-roles')]);
    expect((await listAlerts(owner)).alerts).toMatchObject([{ title: '3 people left Engineering in December 2026', cards: [] }]);
    await checkAlerts(orgId, morning('2027-01-03'));
    expect(await titles()).toHaveLength(1);
  });

  it('links to cards on the reader\'s own dashboards, or else to a colleague\'s by name', async () => {
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    await prisma.user.update({ where: { id: owner.id }, data: { name: 'Achieng Otieno' } });
    const links = async (who: AlertPerson) => (await listAlerts(who)).alerts[0]!.cards.map((c) => `${c.title}, ${c.dashboard}, ${c.owner}`);
    expect((await links(owner))[0]).toBe('Attrition Rate, People, null');
    expect((await links(member))[0]).toBe('Attrition Rate, People, Achieng Otieno');
    // A Viewer's list holds every dashboard.
    expect((await links(await person('VIEWER')))[0]).toBe('Attrition Rate, People, null');

    await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: member.id, name: 'Mine', layoutConfig: { widgets: [card('chart-hires-vs-attrition')] } as object } });
    await checkAlerts(orgId, morning('2027-01-03'));
    expect(await links(member)).toEqual(['Hires vs Departures, Mine, null']);
    expect((await listAlerts(member)).alerts[0]!.filter).toEqual({ key: 'department', value: 'Engineering' });
  });

  it('has nothing to check without a dashboard', async () => {
    await prisma.dashboardLayout.delete({ where: { id: layoutId } });
    await leave(THREE);
    expect(await checkAlerts(orgId, morning('2027-01-02'))).toEqual({ cards: 0, followed: 0, leftOut: [] });
    expect(await titles()).toEqual([]);
  });

  it('is muted by one person for every card about the same number, and only for them', async () => {
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    expect(await muteCard(member, card('chart-hires-vs-attrition'), true)).toEqual(['People joining', 'People leaving']);
    const mine = await listAlerts(member);
    expect(mine.alerts.map((a) => [a.muted, a.mutes])).toEqual([[true, ['People leaving']]]);
    expect(mine.mutes).toEqual([{ key: 'hires', label: 'People joining' }, { key: 'leavers', label: 'People leaving' }]);
    expect([await countNewAlerts(member), await countNewAlerts(owner)]).toEqual([0, 1]);
    const states = await alertStates(member, [card('kpi-attrition'), card('kpi-headcount'), custom('Top offer', { field: 'offer.baseSalary', aggregation: 'max' })]);
    expect(Object.values(states)).toEqual(['muted', 'on', 'never']);

    await unmute(member, 'leavers');
    expect(await countNewAlerts(member)).toBe(1);
    // Muting from the alert itself does the same.
    const { id } = (await listAlerts(member)).alerts[0]!;
    expect(await muteAlert(member, id, true)).toEqual(['People leaving']);
    expect(await countNewAlerts(member)).toBe(0);
    expect(await muteAlert(member, id, false)).toEqual(['People leaving']);
    expect(await countNewAlerts(member)).toBe(1);
    await expect(muteCard(member, custom('Top offer', { field: 'offer.baseSalary', aggregation: 'max' }), true)).rejects.toThrow(/No alerts can come from this card/);
  });

  it('keeps alerts on restricted fields with Owners and Admins, also when restricted later', async () => {
    const contract = { organisationId: orgId, entity: 'employee', key: 'contract', label: 'Contract', type: 'string' };
    const field = await prisma.fieldDefinition.create({ data: contract });
    for (const e of await prisma.employee.findMany({ where: { organisationId: orgId }, select: { id: true } })) await prisma.employee.update({ where: { id: e.id }, data: { attributes: { contract: 'Union' } } });
    await draw([custom('Union members leaving', { field: 'employee.count', dateField: 'employee.endDate', filters: [{ field: 'employee.attr.contract', operator: 'equals', value: 'Union' }] })]);
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    expect([(await titles(owner)).length, (await titles(member)).length, await countNewAlerts(member)]).toEqual([1, 1, 1]);

    await prisma.fieldDefinition.update({ where: { id: field.id }, data: { restricted: true } });
    expect([(await titles(owner)).length, (await titles(member)).length]).toEqual([1, 0]);
    const { id } = (await listAlerts(owner)).alerts[0]!;
    await expect(muteAlert(member, id, true)).rejects.toThrow('Not found.');
    await checkAlerts(orgId, morning('2027-01-03'));
    expect([await countNewAlerts(owner), await countNewAlerts(member)]).toEqual([1, 0]);
    await setAlertEmails(member, true, day('2027-01-01'));
    expect(await alertEmails(orgId, morning('2027-01-03'))).toEqual([]);
  });

  it('emails each person only what is new to them, and only when they asked', async () => {
    const at = morning('2027-01-02');
    await leave(THREE);
    await checkAlerts(orgId, at);
    expect(await alertEmails(orgId, at)).toEqual([]);
    await setAlertEmails(member, true, morning('2027-01-01'));
    // Turning them on twice does not start again.
    await setAlertEmails(member, true, morning('2027-01-03'));
    const [email, ...others] = await alertEmails(orgId, at);
    expect(others).toEqual([]);
    expect(email).toMatchObject({ organisationName: expect.stringContaining('Alerts Org'), alerts: [{ title: '3 people left Engineering in December 2026' }], more: 0, upTo: at });
    await alertsEmailed(email!);
    expect(await alertEmails(orgId, at)).toEqual([]);

    // What they have already read in Koora is not sent, and neither is what they muted.
    await setAlertEmails(owner, true, morning('2027-01-01'));
    expect(await alertEmails(orgId, at)).toHaveLength(1);
    await markAlertsSeen(owner, at);
    expect(await countNewAlerts(owner)).toBe(0);
    expect(await alertEmails(orgId, at)).toEqual([]);
    await setAlertEmails(member, false);
    await setAlertEmails(member, true, morning('2027-01-01'));
    await muteCard(member, card('kpi-attrition'), true);
    expect(await alertEmails(orgId, at)).toEqual([]);
    // Old news stays in the list.
    await unmute(member, 'leavers');
    expect(await alertEmails(orgId, morning('2027-01-03'))).toHaveLength(1);
    expect(await alertEmails(orgId, morning('2027-01-10'))).toEqual([]);
  });

  it('raises less or more as the organisation chooses, and checks at once', async () => {
    // One each from three teams, where two left in the worst month before: more than usual, but it happens.
    for (const [team, date] of [['Sales', '2026-12-04'], ['Engineering', '2026-12-18'], ['Operations', '2026-12-29']]) await leave([date!], team);
    await checkAlerts(orgId, morning('2027-01-02'));
    expect(await titles()).toEqual([]);
    await setAlertSensitivity(orgId, 'more', morning('2027-01-02'));
    const { alerts, sensitivity } = await listAlerts(owner);
    expect([sensitivity, alerts.map((a) => a.title)]).toEqual(['more', ['3 people left in December 2026']]);
    // Back to fewer: it is taken off the list again.
    await setAlertSensitivity(orgId, 'balanced', morning('2027-01-02'));
    expect(await titles()).toEqual([]);
  });

  it('claims each organisation once a day, at five in the morning where it is', async () => {
    const mine = async (at: string) => (await claimDueChecks(new Date(at))).includes(orgId);
    expect(await mine('2027-01-02T10:20:00Z')).toBe(true);
    expect(await mine('2027-01-02T11:20:00Z')).toBe(false);
    expect(await mine('2027-01-03T01:20:00Z')).toBe(false);
    expect(await mine('2027-01-03T02:20:00Z')).toBe(true);
    await prisma.organisation.update({ where: { id: orgId }, data: { timezone: 'America/New_York' } });
    expect(await mine('2027-01-04T02:20:00Z')).toBe(true);
    expect(await mine('2027-01-04T09:20:00Z')).toBe(false);
    expect(await mine('2027-01-04T10:20:00Z')).toBe(true);
  });

  it('finds an alert of another organisation the person belongs to', async () => {
    await leave(THREE);
    await checkAlerts(orgId, morning('2027-01-02'));
    const { id } = (await listAlerts(owner)).alerts[0]!;
    const other = (await createTestOrg(prisma, 'Agency')).id;
    try {
      const user = await createTestUser(prisma, { organisationId: other, role: 'OWNER' });
      expect(await findAlertElsewhere(user.id, id)).toBeNull();
      expect((await listAlerts({ id: user.id, organisationId: other, role: 'OWNER' }, id)).alerts).toEqual([]);
      await addMembership(prisma, user.id, orgId, 'MEMBER');
      expect(await findAlertElsewhere(user.id, id)).toMatchObject({ organisationId: orgId });
      await prisma.alert.update({ where: { id }, data: { restricted: true } });
      expect(await findAlertElsewhere(user.id, id)).toBeNull();
    } finally {
      await deleteTestOrg(prisma, other);
    }
  });
});

describe.skipIf(!hasTestDatabase)('the unchanged sample', () => {
  let orgId = '';
  let owner: AlertPerson;
  const raised = async (at: string) => {
    await checkAlerts(orgId, morning(at));
    return (await listAlerts(owner)).alerts.map((a) => `${at}: ${a.title}. ${a.why}`);
  };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Quiet Org')).id;
    await seedPeopleSample(prisma, orgId);
    await seedHiringSample(prisma, orgId);
    const user = await createTestUser(prisma, { organisationId: orgId, role: 'OWNER' });
    owner = { id: user.id, organisationId: orgId, role: 'OWNER' };
    const [fields, datasets] = await Promise.all([getMetricFields(orgId), purposedDatasets(orgId)]);
    const made = [...datasets.map((d) => cardSetFor(d, fields)), journeySet({ employees: 60, roles: 22, applications: 60, offers: 25 }, datasets, fields, true)].flatMap((s) => (s ? [s.layout.widgets] : []));
    expect(made.length).toBeGreaterThan(3);
    const all = [
      WIDGET_LIST.map((w) => card(w.id)),
      [card('chart-workforce-mix', { breakdownBy: 'level' }), ...Object.keys(CUSTOM_CARD_PRESETS).map((metricKey) => card('custom-card', { metricKey }))],
      ...made,
    ];
    for (const [i, cards] of all.entries()) await prisma.dashboardLayout.create({ data: { organisationId: orgId, createdByUserId: user.id, name: `Dashboard ${i + 1}`, layoutConfig: { widgets: cards } as object } });
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('raises nothing from any card, on any morning from September to March', async () => {
    const found: string[] = [];
    for (let d = new Date('2026-09-01'); d < new Date('2027-03-15'); d = new Date(d.getTime() + 5 * 86_400_000)) found.push(...(await raised(d.toISOString().slice(0, 10))));
    expect(found).toEqual([]);
    // 39 whole checks, which take longer when the other test files run beside them.
  }, 60_000);

  it('can check most of its cards, and says why for the rest', async () => {
    const { cards, followed, leftOut } = await checkAlerts(orgId, morning('2027-01-02'));
    expect([cards, followed]).toEqual([49, 27]);
    const reasons = (title: string) => leftOut.filter((l) => l.title === title).map((l) => l.reason);
    expect(reasons('Average rating')).toEqual([expect.stringContaining('only the latest figures')]);
    expect(reasons('Offer Acceptance Rate')).toEqual([expect.stringContaining('at least 5 records each')]);
    // A card with a ready-made metric goes by the metric's name.
    expect(reasons('Avg Accepted Offer Salary')).toHaveLength(1);
    expect(leftOut.map((l) => l.title)).not.toContain('Custom Metric Card');
  });
});
