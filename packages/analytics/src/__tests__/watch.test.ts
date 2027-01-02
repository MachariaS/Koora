import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { seedHiringSample, seedPeopleSample } from '@koora/db/src/testingSample';
import { CUSTOM_CARD_PRESETS, METRIC_FIELDS, getMetricFields, type MetricConfig, type MetricFieldRegistry } from '../metrics';
import { monthOf, planWatch, recordsBehind, watchFields, watchNumbers, type Finding, type WatchPlan } from '../watch';

/** The balanced setting. */
const LIMIT = 1 / 500;
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const card = (config: Partial<MetricConfig> & { field: string }): MetricConfig => ({ aggregation: 'count', filters: [], rateFilters: [], ...config });
const label = (f: Finding) => `${f.group?.value ?? 'everyone'} ${f.verdict.direction} ${f.value} in ${Math.floor(f.month / 12)}-${String((f.month % 12) + 1).padStart(2, '0')}`;

const plan = (config: unknown, fields: MetricFieldRegistry): Extract<WatchPlan, { ok: true }> => {
  const made = planWatch(config, fields);
  if (!made.ok) throw new Error(made.reason);
  return made;
};

describe('what a card is followed by', () => {
  const fields = watchFields(METRIC_FIELDS);
  const keys = (config: unknown) => plan(config, fields).watches.map((w) => w.key);
  const engineering = { field: 'employee.department', operator: 'equals' as const, value: 'Engineering' };

  it('follows a count of people through the ones who join and leave', () => {
    const headcount = plan(CUSTOM_CARD_PRESETS['headcount-by-level']!.config, fields);
    expect(headcount).toMatchObject({ direct: false, groups: ['employee.level'] });
    expect(headcount.watches.map((w) => [w.key, w.dateField])).toEqual([['hires', 'employee.startDate'], ['leavers', 'employee.endDate']]);
  });

  it('gives every card about leavers the same number, whatever it is called or drawn by', () => {
    const byMonth = card({ field: 'employee.count', dateField: 'employee.endDate', groupBy: 'employee.endDate', dateLevel: 'quarter' });
    const byTeam = card({ field: 'employee.count', dateField: 'employee.endDate', groupBy: 'employee.department' });
    expect([byMonth, byTeam, CUSTOM_CARD_PRESETS['attrition-rate-12m']!.config].map(keys)).toEqual([['leavers'], ['leavers'], ['leavers']]);
    expect(plan(byTeam, fields)).toMatchObject({ direct: true, groups: ['employee.department'] });
  });

  it('keeps a card about one team apart, in whatever order its filters are', () => {
    const full = { field: 'employee.employmentType', operator: 'in' as const, value: ['FULL_TIME', 'PART_TIME'] };
    const turned = { ...full, value: ['PART_TIME', 'FULL_TIME'] };
    const leaving = { field: 'employee.count', dateField: 'employee.endDate' };
    const [one, two, other] = [card({ ...leaving, filters: [engineering, full] }), card({ ...leaving, filters: [turned, engineering] }), card({ ...leaving, filters: [engineering] })].map(keys);
    expect(one).toEqual(two);
    expect(one).not.toEqual(other);
    expect(one![0]).toMatch(/^leavers:[0-9a-f]{16}$/);
  });

  it('drops what makes someone an employee today: people who left have another status', () => {
    const active = { field: 'employee.status', operator: 'equals' as const, value: 'ACTIVE' };
    expect(keys(card({ field: 'employee.count', filters: [active] }))).toEqual(['hires', 'leavers']);
  });

  it('follows open roles through roles opened, and applications through those received', () => {
    const open = plan(card({ field: 'pipelineRole.count', filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'OPEN' }] }), fields);
    expect(open).toMatchObject({ direct: false, watches: [{ dateField: 'pipelineRole.openedAt', filters: [], figure: 'count' }] });
    const waiting = plan(CUSTOM_CARD_PRESETS['applications-per-open-role']!.config, fields);
    expect(waiting).toMatchObject({ direct: false, watches: [{ model: 'application', dateField: 'application.appliedAt', filters: [] }] });
  });

  it('keeps a status that past months have too', () => {
    const accepted = plan(CUSTOM_CARD_PRESETS['avg-accepted-offer-salary']!.config, fields);
    expect(accepted).toMatchObject({ direct: true, watches: [{ figure: 'level', dateField: 'offer.extendedAt', filters: [{ value: 'ACCEPTED' }] }] });
    expect(plan(CUSTOM_CARD_PRESETS['offer-acceptance-rate']!.config, fields)).toMatchObject({ direct: true, watches: [{ figure: 'level', rateFilters: [{ value: 'ACCEPTED' }] }] });
  });

  it('says in words why a card cannot be followed', () => {
    const why = (config: unknown) => (planWatch(config, fields) as { reason: string }).reason;
    expect(why(card({ field: 'offer.baseSalary', aggregation: 'max', dateField: 'offer.extendedAt' }))).toContain('smallest or largest');
    expect(why(card({ field: 'employee.attr.gone' }))).toContain('fixed first');
    expect(why({ nonsense: true })).toContain('fixed first');
  });
});

describe.skipIf(!hasTestDatabase)('what stands out', () => {
  let orgId: string;
  let fields: MetricFieldRegistry;
  const start = async () => {
    orgId = (await createTestOrg(prisma, 'Watch Org')).id;
  };
  afterEach(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  interface Team {
    stay?: number;
    left?: string[];
    joined?: string[];
    location?: string;
  }
  /** Teams of people who joined in 2022, and the days others joined or left. Someone left Legal long ago, so leavers have been recorded since. */
  const company = async (teams: Record<string, Team>) => {
    const people = Object.entries({ Legal: { stay: 2, left: ['2023-02-10'] } as Team, ...teams }).flatMap(([department, t]) => {
      const person = { organisationId: orgId, department, location: t.location ?? 'Nairobi', startDate: day('2022-03-01') };
      return [
        ...Array.from({ length: t.stay ?? 0 }, () => person),
        ...(t.left ?? []).map((iso) => ({ ...person, endDate: day(iso), status: 'INACTIVE' as const })),
        ...(t.joined ?? []).map((iso) => ({ ...person, startDate: day(iso) })),
      ];
    });
    await prisma.employee.createMany({ data: people.map((p, i) => ({ ...p, fullName: `Person ${i + 1}` })) });
    fields = watchFields(await getMetricFields(orgId));
  };
  const look = async (configs: MetricConfig[], today: string, limit = LIMIT) => {
    const requests = configs.flatMap((c) => { const p = plan(c, fields); return p.watches.map((watch) => ({ watch, groups: ['employee.department', ...p.groups] })); });
    const { findings, problems } = await watchNumbers(orgId, requests, fields, day(today), limit);
    return { findings: findings.filter((f) => !f.echo), echoes: findings.filter((f) => f.echo), problems };
  };

  const LEAVERS = card({ field: 'employee.count', dateField: 'employee.endDate', groupBy: 'employee.location' });
  const HIRES = card({ field: 'employee.count', dateField: 'employee.startDate' });

  it('finds three leavers in a team of 14 once, where it stands out most', async () => {
    await start();
    await company({ Engineering: { stay: 11, left: ['2026-12-03', '2026-12-11', '2026-12-19'] }, Sales: { stay: 20, left: ['2025-06-04'] }, Support: { stay: 12, location: 'Lagos' } });
    const { findings, echoes, problems } = await look([LEAVERS], '2027-01-02');
    expect(findings.map(label)).toEqual(['Engineering high 3 in 2026-12']);
    // The same three people left Nairobi and the company.
    expect(echoes.map(label).sort()).toEqual(['Nairobi high 3 in 2026-12', 'everyone high 3 in 2026-12']);
    expect(echoes.map((f) => f.ids)).toEqual([findings[0]!.ids, findings[0]!.ids]);
    expect(findings[0]).toMatchObject({ group: { field: 'employee.department' }, people: 14, covers: 14, soFar: false, verdict: { former: 0, compared: 12 } });
    expect(findings[0]!.months.map((m) => m.value)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]);
    expect(problems.size).toBe(0);

    // The people behind it are the three it counted, and only them.
    const behind = await recordsBehind(orgId, findings[0]!, fields, day('2027-01-02'));
    expect(behind.total).toBe(3);
    const left = await prisma.employee.findMany({ where: { organisationId: orgId, endDate: { gte: day('2026-12-01') } }, orderBy: { endDate: 'asc' } });
    expect(behind.rows.map((r) => r.id)).toEqual(left.map((e) => e.id));
  });

  it('counts someone working their notice only once they have left', async () => {
    await start();
    await company({ Engineering: { stay: 11, left: ['2027-01-05', '2027-01-08', '2027-01-20'] }, Sales: { stay: 20 } });
    expect((await look([LEAVERS], '2027-01-09')).findings).toEqual([]);
    const then = await look([LEAVERS], '2027-01-20');
    expect(then.findings.map(label)).toEqual(['Engineering high 3 in 2027-01']);
    expect(then.findings[0]!.soFar).toBe(true);
  });

  it('never singles out a team of fewer than five people', async () => {
    await start();
    await company({ Board: { stay: 1, left: ['2026-12-03', '2026-12-11', '2026-12-19'] }, Sales: { stay: 30 } });
    const { findings } = await look([LEAVERS], '2027-01-02', 1);
    expect(findings.filter((f) => f.group?.field === 'employee.department')).toEqual([]);
    await prisma.employee.create({ data: { organisationId: orgId, fullName: 'Person 99', department: 'Board', location: 'Nairobi', startDate: day('2022-03-01') } });
    expect((await look([LEAVERS], '2027-01-02')).findings.map(label)).toEqual(['Board high 3 in 2026-12']);
  });

  it('speaks of everyone when people left from all over', async () => {
    await start();
    const one = { stay: 9 };
    await company({ Engineering: { ...one, left: ['2026-12-03'] }, Sales: { ...one, left: ['2026-12-05'] }, Support: { ...one, left: ['2026-12-09'] }, Finance: { ...one, left: ['2026-12-11'] }, People: one });
    expect((await look([LEAVERS], '2027-01-02')).findings.map(label)).toEqual(['everyone high 4 in 2026-12']);
  });

  it('speaks of the teams when more than one stands out, and not of everyone as well', async () => {
    await start();
    const three = (d: string) => [`2026-12-0${d}`, `2026-12-1${d}`, `2026-12-2${d}`];
    await company({ Engineering: { stay: 11, left: three('3') }, Sales: { stay: 9, left: three('4') }, Support: { stay: 14 } });
    const found = (await look([LEAVERS], '2027-01-02')).findings.map(label).sort();
    expect(found).toEqual(['Engineering high 3 in 2026-12', 'Sales high 3 in 2026-12']);
  });

  it('notices leavers entered months late, and forgets what is long past', async () => {
    await start();
    await company({ Engineering: { stay: 11, left: ['2026-08-03', '2026-08-11', '2026-08-19'] }, Sales: { stay: 20 } });
    expect((await look([LEAVERS], '2027-01-02')).findings.map(label)).toEqual(['Engineering high 3 in 2026-08']);
    expect((await look([LEAVERS], '2027-02-28')).findings.map(label)).toEqual(['Engineering high 3 in 2026-08']);
    expect((await look([LEAVERS], '2027-03-01')).findings).toEqual([]);
  });

  it('merges the spellings of one team', async () => {
    await start();
    await company({ Engineering: { stay: 7, left: ['2026-12-03'] }, engineering: { stay: 2, left: ['2026-12-11'] }, ' Engineering ': { stay: 2, left: ['2026-12-19'] }, Sales: { stay: 20 } });
    const { findings } = await look([LEAVERS], '2027-01-02');
    expect(findings).toMatchObject([{ value: 3, people: 14, group: { field: 'employee.department' } }]);
    expect((await recordsBehind(orgId, findings[0]!, fields, day('2027-01-02'))).total).toBe(3);
  });

  it('waits for late entries before it calls a month low', async () => {
    await start();
    // Seven people join every month of 2025 and 2026 but December.
    const joined = Array.from({ length: 23 }, (_, i) => Array.from({ length: 7 }, (_, d) => new Date(Date.UTC(2025, i, 3 + d * 3)).toISOString().slice(0, 10))).flat();
    await company({ Sales: { stay: 60, joined } });
    expect((await look([HIRES], '2027-01-10')).findings).toEqual([]);
    // Nothing is known after November: the sheet may not have been filled in.
    expect((await look([HIRES], '2027-01-20')).findings).toEqual([]);
    await prisma.employee.create({ data: { organisationId: orgId, fullName: 'New', department: 'Support', location: 'Lagos', startDate: day('2027-01-04') } });
    expect((await look([HIRES], '2027-01-14')).findings).toEqual([]);
    expect((await look([HIRES], '2027-01-15')).findings.map(label)).toEqual(['everyone low 0 in 2026-12']);
  });

  it('needs a year of months before it says anything', async () => {
    await start();
    await company({ Engineering: { stay: 20, left: ['2026-02-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-08'] } });
    await prisma.employee.deleteMany({ where: { organisationId: orgId, department: 'Legal' } });
    const { findings, problems } = await look([LEAVERS], '2027-01-02');
    expect(findings).toEqual([]);
    expect([...problems]).toEqual([['leavers', 'It needs a year of earlier months to compare.']]);
  });

  it('judges a share by how many records it has, and never by fewer than five', async () => {
    await start();
    await company({});
    const role = await prisma.pipelineRole.create({ data: { organisationId: orgId, title: 'Role', department: 'Sales', openedAt: day('2025-01-01') } });
    const offers = async (iso: string, accepted: number, declined: number) => {
      for (let i = 0; i < accepted + declined; i++) {
        const application = await prisma.application.create({ data: { pipelineRoleId: role.id, candidateName: 'Candidate', stage: 'Offer' } });
        await prisma.offer.create({ data: { organisationId: orgId, applicationId: application.id, status: i < accepted ? 'ACCEPTED' : 'DECLINED', extendedAt: day(iso) } });
      }
    };
    for (let m = 0; m < 14; m++) await offers(new Date(Date.UTC(2025, 9 + m, 12)).toISOString().slice(0, 10), 8, 2);
    await offers('2026-12-12', 0, 4);
    await offers('2027-01-04', 5, 1);
    const RATE = CUSTOM_CARD_PRESETS['offer-acceptance-rate']!.config;
    const look12 = () => watchNumbers(orgId, plan(RATE, fields).watches.map((watch) => ({ watch, groups: [] })), fields, day('2027-01-16'), LIMIT);
    // Four declined offers are four people's choices, not a trend.
    expect((await look12()).findings).toEqual([]);
    await offers('2026-12-20', 1, 7);
    const { findings } = await look12();
    expect(findings.map(label)).toEqual(['everyone low 8.33 in 2026-12']);
  });

  it('reads the date, the person and the currency of a dataset', async () => {
    await start();
    await company({ Sales: { stay: 12 } });
    const dataset = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_claims', name: 'Claims', timeColumn: 'claimed', grain: 'month' } });
    const columns = [['claimed', 'Claimed on', 'date'], ['staff_no', 'Staff no', 'string'], ['amount', 'Amount', 'number'], ['reason', 'Reason', 'string'], ['state', 'Approval status', 'string']] as const;
    await prisma.fieldDefinition.createMany({ data: columns.map(([key, l, type]) => ({ organisationId: orgId, entity: 'ds_claims', key, label: l, type })) });
    const claim = (month: number, staff: number, amount = 100) => ({
      organisationId: orgId, datasetId: dataset.id,
      attributes: { claimed: new Date(Date.UTC(2025, month, 2 + staff)).toISOString(), staff_no: `S${staff}`, amount, reason: 'Travel', state: staff % 2 ? 'Approved' : 'Pending' },
    });
    await prisma.datasetRow.createMany({ data: Array.from({ length: 23 }, (_, m) => [claim(m, 1), claim(m, 2, 110 + (m % 3) * 5)]).flat() });
    // Twelve claims by two people in December: an event, but about two people.
    await prisma.datasetRow.createMany({ data: Array.from({ length: 12 }, (_, i) => claim(23, 1 + (i % 2))) });
    fields = watchFields(await getMetricFields(orgId));
    const count = plan(card({ field: 'ds_claims.count', groupBy: 'ds_claims.attr.reason', filters: [{ field: 'ds_claims.attr.state', operator: 'equals', value: 'Pending' }] }), fields);
    expect(count).toMatchObject({ direct: false, groups: ['ds_claims.attr.reason'], watches: [{ dateField: 'ds_claims.attr.claimed', filters: [] }] });
    const requests = count.watches.map((watch) => ({ watch, groups: count.groups }));
    expect((await watchNumbers(orgId, requests, fields, day('2027-01-02'), LIMIT)).findings).toEqual([]);

    await prisma.datasetRow.createMany({ data: [3, 4, 5].map((staff) => claim(23, staff)) });
    const { findings } = await watchNumbers(orgId, requests, fields, day('2027-01-02'), LIMIT);
    expect(findings).toMatchObject([{ value: 15, covers: 5 }]);
  });

  it('does not point at a small team in records that leave the names out', async () => {
    await start();
    await company({ Sales: { stay: 12 }, Support: { stay: 30 } });
    const dataset = await prisma.dataset.create({ data: { organisationId: orgId, key: 'ds_sick_days', name: 'Sick days', timeColumn: 'taken', grain: 'month' } });
    for (const [key, l, type] of [['taken', 'Taken on', 'date'], ['team', 'Team', 'string'], ['kind', 'Kind', 'string']]) await prisma.fieldDefinition.create({ data: { organisationId: orgId, entity: 'ds_sick_days', key: key!, label: l!, type: type! } });
    await prisma.dimensionLink.create({ data: { organisationId: orgId, fieldKey: 'ds_sick_days.attr.team', dimension: 'department' } });
    const sick = (month: number, team: string, n: number) => Array.from({ length: n }, (_, i) => ({ organisationId: orgId, datasetId: dataset.id, attributes: { taken: new Date(Date.UTC(2025, month, 2 + i)).toISOString(), team, kind: 'Sick' } }));
    await prisma.datasetRow.createMany({ data: Array.from({ length: 23 }, (_, m) => [...sick(m, 'Support', 12 + (m % 4)), ...sick(m, 'Sales', m % 2), ...sick(m, 'Legal', m % 2)]).flat() });
    await prisma.datasetRow.createMany({ data: [...sick(23, 'Support', 12), ...sick(23, 'Legal', 24), ...sick(23, 'Sales', 1)] });
    fields = watchFields(await getMetricFields(orgId));
    const count = plan(card({ field: 'ds_sick_days.count' }), fields);
    expect(count.watches[0]!.dateField).toBe('ds_sick_days.attr.taken');
    const by = async (today: string) => (await watchNumbers(orgId, count.watches.map((watch) => ({ watch, groups: ['ds_sick_days.attr.team'] })), fields, day(today), LIMIT)).findings.map(label);
    // Legal has two people. Everyone together is all that may be said.
    expect(await by('2027-01-02')).toEqual(['everyone high 37 in 2026-12']);
    await prisma.employee.createMany({ data: [1, 2, 3].map((n) => ({ organisationId: orgId, fullName: `New ${n}`, department: 'Legal', startDate: day('2022-03-01') })) });
    expect(await by('2027-01-02')).toContain('Legal high 24 in 2026-12');
  });
});

describe.skipIf(!hasTestDatabase)('the sample', () => {
  let orgId: string;
  let fields: MetricFieldRegistry;
  const configs = (): MetricConfig[] => [
    ...['employee.department', 'employee.location', 'employee.level', 'employee.employmentType'].flatMap((groupBy) => [
      card({ field: 'employee.count', dateField: 'employee.startDate', groupBy }),
      card({ field: 'employee.count', dateField: 'employee.endDate', groupBy }),
    ]),
    card({ field: 'pipelineRole.count', dateField: 'pipelineRole.openedAt', groupBy: 'pipelineRole.department' }),
    card({ field: 'application.count' }),
    CUSTOM_CARD_PRESETS['offer-acceptance-rate']!.config,
    card({ field: 'ds_time_off.count', dateField: 'ds_time_off.attr.start_date', groupBy: 'ds_time_off.attr.leave_type' }),
    card({ field: 'ds_time_off.attr.days', aggregation: 'sum', dateField: 'ds_time_off.attr.start_date', groupBy: 'ds_time_off.attr.leave_type' }),
    card({ field: 'ds_time_off.attr.days', aggregation: 'sum', dateField: 'ds_time_off.attr.start_date', filters: [{ field: 'ds_time_off.attr.status', operator: 'equals', value: 'Approved' }] }),
    card({ field: 'ds_performance_reviews.attr.rating', aggregation: 'average', dateField: 'ds_performance_reviews.attr.review_date' }),
  ];
  const look = async (today: string) =>
    watchNumbers(orgId, configs().flatMap((c) => { const p = plan(c, fields); return p.watches.map((watch) => ({ watch, groups: p.groups })); }), fields, day(today), LIMIT);

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Watch Sample Org')).id;
    await seedPeopleSample(prisma, orgId);
    await seedHiringSample(prisma, orgId);
    fields = watchFields(await getMetricFields(orgId));
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('has nothing to say, whatever day it is read on', async () => {
    const days = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i * 7)).toISOString().slice(0, 10));
    const found: string[] = [];
    for (const today of days) found.push(...(await look(today)).findings.map((f) => `${today}: ${f.watch.key} ${label(f)} (1 in ${Math.round(1 / f.verdict.chance)})`));
    expect(found).toEqual([]);
  });

  it('tells of three more Engineering leavers the next morning', async () => {
    const staying = await prisma.employee.findMany({ where: { organisationId: orgId, department: 'Engineering', status: 'ACTIVE' }, orderBy: { externalId: 'asc' }, take: 3 });
    try {
      for (const [i, e] of staying.entries()) await prisma.employee.update({ where: { id: e.id }, data: { status: 'INACTIVE', endDate: day(['2026-12-04', '2026-12-18', '2027-01-01'][i]!) } });
      // Two in December and one in January are not an event.
      expect((await look('2027-01-02')).findings).toEqual([]);
      await prisma.employee.update({ where: { id: staying[2]!.id }, data: { endDate: day('2026-12-31') } });
      const { findings } = await look('2027-01-01');
      expect(findings.map(label)).toEqual(['Engineering high 3 in 2026-12']);
      expect(findings[0]).toMatchObject({ people: 14, verdict: { former: 1 } });
      expect(monthOf(day('2026-12-31'))).toBe(findings[0]!.month);
    } finally {
      await prisma.employee.updateMany({ where: { id: { in: staying.map((e) => e.id) } }, data: { status: 'ACTIVE', endDate: null } });
    }
  });
});
