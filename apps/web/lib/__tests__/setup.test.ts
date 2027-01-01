import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WidgetInstance } from '@koora/agent';
import { prisma, recordActivation, type ActivationStep } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { dashboardSetup, getSetup, hideSetup, openedDashboard, setupView, type SetupFacts, type SetupSource } from '../setup';
import { DASHBOARD_TEMPLATES } from '../widgets/templates';

// ── What each step says, and when it ticks itself off ────────────────────────

const facts = (over: Omit<Partial<SetupFacts>, 'reached'> & { reached?: ActivationStep[] } = {}): SetupFacts => ({
  sources: [],
  issues: [],
  invited: false,
  lapsedInvite: null,
  ...over,
  reached: new Set(over.reached ?? ['SIGNED_UP']),
});
const source = (over: Partial<SetupSource> = {}): SetupSource => ({ name: 'staff.csv', kind: 'CSV', status: 'PENDING', unconfirmed: false, justConnected: false, run: null, ...over });
const run = (status: NonNullable<SetupSource['run']>['status'], over: Partial<NonNullable<SetupSource['run']>> = {}): SetupSource['run'] => ({
  id: 'r1',
  status,
  rowsTotal: null,
  rowsFailed: null,
  workbook: null,
  expired: false,
  ...over,
});
const CONNECTED: ActivationStep[] = ['SIGNED_UP', 'SOURCE_CONNECTED'];
const IMPORTED: ActivationStep[] = [...CONNECTED, 'IMPORT_COMPLETED'];
const SEEN: ActivationStep[] = [...IMPORTED, 'DASHBOARD_VIEWED'];

const step = (key: string, f: SetupFacts) => setupView(f)!.steps.find((s) => s.key === key)!;

describe('setup checklist (F6)', () => {
  it('starts with four open steps, in order, and is gone once all are done', () => {
    const steps = setupView(facts())!.steps;
    expect(steps.map((s) => [s.title, s.done])).toEqual([
      ['Connect your data', false],
      ['Check the columns', false],
      ['See your numbers', false],
      ['Invite someone', false],
    ]);
    expect(setupView(facts({ reached: SEEN, sources: [source({ run: run('COMPLETE') })], invited: true }))).toBeNull();
    // Problems in the data stay on the Data quality page. They do not keep a finished checklist open.
    expect(setupView(facts({ reached: SEEN, invited: true, issues: [{ kind: 'missing_start_date', count: 3 }] }))).toBeNull();
  });

  describe('connect your data', () => {
    it('ticks when the first source is connected', () => {
      expect(step('connect', facts())).toMatchObject({ done: false, link: { label: 'Connect data', href: '/data-sources' } });
      expect(step('connect', facts({ reached: CONNECTED, sources: [source()] }))).toMatchObject({ done: true, note: null, link: null });
    });

    it('opens again when the only source is deleted before anything came from it', () => {
      expect(step('connect', facts({ reached: CONNECTED })).done).toBe(false);
      expect(step('connect', facts({ reached: IMPORTED })).done).toBe(true);
    });
  });

  describe('check the columns', () => {
    const columns = (sources: SetupSource[], reached = CONNECTED) => step('columns', facts({ reached, sources }));
    const working = (sources: SetupSource[]) => setupView(facts({ reached: CONNECTED, sources }))!.working;

    it('says what comes next before anything is connected', () => {
      expect(columns([])).toMatchObject({ done: false, note: 'Koora suggests what each column holds, and you confirm it.', link: null, problem: null });
    });

    it('follows one upload from reading to ready', () => {
      const reading = [source({ run: run('QUEUED') })];
      expect(columns(reading)).toMatchObject({ note: 'Koora is reading staff.csv.', link: { href: '/imports/r1' } });
      expect(working(reading)).toBe(true);

      const ready = [source({ run: run('MAPPED_PENDING') })];
      expect(columns(ready)).toMatchObject({ done: false, note: 'staff.csv is ready for you to check.', link: { label: 'Check columns', href: '/imports/r1/map' }, problem: null });
      expect(working(ready)).toBe(false);
    });

    it('ticks when the first import has brought rows in', () => {
      expect(columns([source({ run: run('COMPLETE') })], IMPORTED)).toMatchObject({ done: true, note: null, link: null, problem: null });
    });

    it('opens the one page a workbook has, and the list when there are several pages', () => {
      const tab = (name: string, id: string) => source({ name, kind: 'GOOGLE_SHEETS', run: run('MAPPED_PENDING', { id, workbook: 'wb1' }) });
      expect(columns([tab('Employees', 'a'), tab('Jobs', 'b'), tab('Offers', 'c')])).toMatchObject({
        note: 'Employees and 2 more are ready for you to check.',
        link: { href: '/imports/workbook/wb1' },
      });
      expect(columns([source({ run: run('MAPPED_PENDING') }), source({ name: 'Team', kind: 'GOOGLE_SHEETS', unconfirmed: true })])).toMatchObject({
        note: 'staff.csv and 1 more are ready for you to check.',
        link: { href: '/data-sources' },
      });
    });

    it('names an import that failed, beside one that is ready', () => {
      expect(columns([source({ run: run('FAILED') })])).toMatchObject({
        done: false,
        note: null,
        problem: { text: 'staff.csv could not be read.', link: { label: 'See why', href: '/imports/r1' } },
      });
      const both = columns([source({ name: 'new.csv', run: run('MAPPED_PENDING', { id: 'r2' }) }), source({ run: run('FAILED') })]);
      expect([both.link!.href, both.problem!.text]).toEqual(['/imports/r2/map', 'staff.csv could not be read.']);
      expect(columns([source({ run: run('COMPLETE') })]).problem!.text).toBe('No rows came in from staff.csv.');
      expect(columns([source({ run: run('MAPPED_PENDING', { expired: true }) })]).problem!.text).toBe('staff.csv was deleted before it was imported. Upload it again.');
    });

    it('names rows that did not come in, once others have', () => {
      expect(columns([source({ run: run('COMPLETE', { rowsTotal: 1060, rowsFailed: 12 }) })], IMPORTED)).toMatchObject({
        done: true,
        problem: { text: '12 of 1,060 rows of staff.csv did not come in.', link: { label: 'See which', href: '/imports/r1' } },
      });
    });

    it('says what a source without an import is waiting for', () => {
      expect(columns([source({ name: 'HR sheet', kind: 'GOOGLE_SHEETS' })]).note).toBe('Finish setting up HR sheet on Data Sources.');
      expect(columns([source({ name: 'Payroll', kind: 'PUSH_API' })]).note).toBe('Payroll is waiting for the first rows from your own system.');
      expect(columns([source({ name: 'Base', kind: 'AIRTABLE', status: 'ERROR' })]).problem!.text).toBe('Base could not be read.');
      const fresh = [source({ name: 'Greenhouse', kind: 'GREENHOUSE', status: 'ACTIVE', justConnected: true })];
      expect([columns(fresh).note, working(fresh)]).toEqual(['Koora is about to read Greenhouse.', true]);
      const never = [source({ name: 'Greenhouse', kind: 'GREENHOUSE', status: 'ACTIVE' })];
      expect([columns(never).note, working(never)]).toEqual(['Greenhouse is connected but has not been read yet. Use Sync now on Data Sources.', false]);
    });

    it('shortens a very long name', () => {
      expect(columns([source({ name: `${'a'.repeat(60)}.csv`, run: run('MAPPED_PENDING') })]).note).toBe(`${'a'.repeat(39)}… is ready for you to check.`);
    });
  });

  describe('see your numbers', () => {
    const numbers = (over: Parameters<typeof facts>[0]) => step('numbers', facts(over));

    it('waits for the data, then asks for the dashboard to be opened', () => {
      expect(numbers({ reached: CONNECTED })).toMatchObject({ done: false, note: 'Your dashboard fills in once your data is in.', link: null });
      expect(numbers({ reached: IMPORTED })).toMatchObject({ done: false, note: 'Your data is in.', link: { label: 'Show my numbers', href: '/dashboard' } });
    });

    it('says why an open dashboard shows nothing of it', () => {
      expect(numbers({ reached: IMPORTED, open: 'empty' })).toMatchObject({ done: false, note: expect.stringMatching(/^Your data is in\. Add cards/), link: null });
      expect(numbers({ reached: IMPORTED, open: 'other-data' })).toMatchObject({ done: false, note: expect.stringMatching(/no card here uses it/), link: null });
    });

    it('ticks when a dashboard has shown them', () => {
      expect(numbers({ reached: SEEN })).toMatchObject({ done: true, note: null, link: null, problem: null });
    });

    it('names the worst problem in the data, in the words and number of the Data quality page', () => {
      expect(numbers({ reached: SEEN, issues: [{ kind: 'missing_start_date', count: 3 }] }).problem).toEqual({
        text: '3 people have no start date, so they are left out of headcount.',
        link: { label: 'Fix it', href: '/data-quality' },
      });
      expect(numbers({ reached: SEEN, issues: [{ kind: 'missing_start_date', count: 1 }] }).problem!.text).toBe('1 person has no start date, so they are left out of headcount.');
      const several = numbers({
        reached: SEEN,
        issues: [
          { kind: 'duplicate_employee', count: 8 },
          { kind: 'missing_start_date', count: 2 },
          { kind: 'stale_source', count: 0 },
        ],
      }).problem!;
      expect([several.text, several.link.label]).toEqual(['2 people have no start date, so they are left out of headcount.', 'See both problems']);
      const three = (['unmapped_value', 'failed_import_rows', 'stale_source'] as const).map((kind) => ({ kind, count: 1 }));
      expect(numbers({ reached: SEEN, issues: three }).problem).toMatchObject({ text: expect.stringMatching(/could not be read/), link: { label: 'See all 3 problems' } });
      // A source that went stale later is not something to set up.
      expect(numbers({ reached: SEEN, issues: [{ kind: 'stale_source', count: 1 }] }).problem).toBeNull();
    });
  });

  describe('invite someone', () => {
    it('ticks when somebody was invited or belongs already, at any time', () => {
      expect(step('invite', facts())).toMatchObject({ done: false, link: { label: 'Invite', href: '/settings?tab=members' } });
      expect(step('invite', facts({ invited: true }))).toMatchObject({ done: true, note: null, link: null, problem: null });
    });

    it('names an invitation that ran out unused', () => {
      expect(step('invite', facts({ invited: true, lapsedInvite: 'ann@acme.test' }))).toMatchObject({
        done: true,
        problem: { text: 'The invitation to ann@acme.test ran out before it was used.', link: { label: 'Send it again' } },
      });
    });
  });
});

// ── With a database: who sees it, and what counts as seeing your numbers ─────

describe.skipIf(!hasTestDatabase)('setup checklist, per person and organisation', () => {
  const made: string[] = [];
  const org = async (name: string) => {
    const { id } = await createTestOrg(prisma, name);
    made.push(id);
    return id;
  };
  const person = async (organisationId: string, role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER') => {
    const { id } = await createTestUser(prisma, { organisationId, role });
    return { id, organisationId, role };
  };
  afterAll(async () => {
    for (const id of made) await deleteTestOrg(prisma, id);
  });

  it('is for Owners and Admins, and never for Members or Viewers', async () => {
    const id = await org('Roles');
    const shown: Record<string, boolean> = {};
    for (const role of ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const) shown[role] = (await dashboardSetup(await person(id, role), 'empty')) !== null;
    expect(shown).toEqual({ OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false });
  });

  it('is hidden for one person in one organisation, and comes back', async () => {
    const [first, second] = [await org('First'), await org('Second')];
    const owner = await person(first, 'OWNER');
    const admin = await person(first, 'ADMIN');
    await prisma.membership.create({ data: { userId: owner.id, organisationId: second, role: 'OWNER' } });

    expect(await hideSetup(owner, true)).toBe(true);
    expect(await dashboardSetup(owner, 'empty')).toBeNull();
    expect(await getSetup(owner)).toMatchObject({ hidden: true, setup: { steps: expect.any(Array) } });
    expect(await dashboardSetup(admin, 'empty')).not.toBeNull();
    expect(await dashboardSetup({ ...owner, organisationId: second }, 'empty')).not.toBeNull();

    await hideSetup(owner, false);
    expect(await dashboardSetup(owner, 'empty')).not.toBeNull();
    expect(await hideSetup({ ...admin, organisationId: second }, true)).toBe(false);
  });

  it('reads the invitations and members of this organisation only', async () => {
    const [mine, other] = [await org('Mine'), await org('Other')];
    const owner = await person(mine, 'OWNER');
    await person(other, 'OWNER');
    await person(other, 'MEMBER');
    const invite = async () => (await getSetup(owner)).setup!.steps.find((s) => s.key === 'invite')!;
    expect((await invite()).done).toBe(false);

    const ann = await prisma.invite.create({ data: { organisationId: mine, email: 'ann@acme.test', expiresAt: new Date(Date.now() + 86_400_000) } });
    expect(await invite()).toMatchObject({ done: true, problem: null });
    await prisma.invite.update({ where: { id: ann.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await invite()).toMatchObject({ done: true, problem: { text: expect.stringContaining('ann@acme.test') } });
    await prisma.invite.update({ where: { id: ann.id }, data: { revokedAt: new Date() } });
    expect(await invite()).toMatchObject({ done: false, problem: null });
    await person(mine, 'MEMBER');
    expect(await invite()).toMatchObject({ done: true, problem: null });
  });

  describe('a dashboard with your own numbers', () => {
    const cards = (template: string) => DASHBOARD_TEMPLATES[template]!.build().widgets;
    const custom = (field: string): WidgetInstance[] => [
      { id: 'c', widgetType: 'custom-card', x: 0, y: 0, w: 3, h: 3, config: { metricConfig: { field, aggregation: 'count', filters: [], rateFilters: [] } } },
    ];
    const recorded = (organisationId: string) => prisma.activationEvent.count({ where: { organisationId, step: 'DASHBOARD_VIEWED' } });
    let neighbour: string;

    beforeAll(async () => {
      // Someone else's people never make this organisation's dashboard count.
      neighbour = await org('Neighbour');
      await prisma.employee.create({ data: { organisationId: neighbour, fullName: 'N One', startDate: new Date('2025-01-01') } });
    });

    it('is not one before any data is in, however many cards it has', async () => {
      const id = await org('No data');
      expect(await openedDashboard(id, cards('executive-overview'))).toBe('other-data');
      expect(await openedDashboard(id, [])).toBe('empty');
      expect(await recorded(id)).toBe(0);
    });

    it('is one for people, for hiring alone, and for a dataset, when a card reads it', async () => {
      const people = await org('People');
      await prisma.employee.create({ data: { organisationId: people, fullName: 'P One' } });
      expect(await openedDashboard(people, [])).toBe('empty');
      expect(await openedDashboard(people, custom('offer.count'))).toBe('other-data');
      expect(await recorded(people)).toBe(0);
      expect(await openedDashboard(people, cards('workforce-analytics'))).toBe('shows-data');
      expect(await recorded(people)).toBe(1);

      // An agency that brings in only jobs never has departments, and still sees its numbers.
      const agency = await org('Agency');
      await prisma.pipelineRole.create({ data: { organisationId: agency, title: 'Nurse' } });
      expect(await openedDashboard(agency, cards('recruitment-funnel'))).toBe('shows-data');

      const training = await org('Training');
      const dataset = await prisma.dataset.create({ data: { organisationId: training, key: 'ds_training', name: 'Training' } });
      expect(await openedDashboard(training, custom('ds_training.count'))).toBe('other-data');
      await prisma.datasetRow.create({ data: { organisationId: training, datasetId: dataset.id, attributes: {} } });
      expect(await openedDashboard(training, cards('workforce-analytics'))).toBe('other-data');
      expect(await openedDashboard(training, custom('ds_training.count'))).toBe('shows-data');
    });

    it('is recorded once, the first time', async () => {
      const id = await org('Once');
      const first = new Date('2026-12-20T10:00:00Z');
      await recordActivation(prisma, id, 'DASHBOARD_VIEWED', first);
      expect(await openedDashboard(id, [])).toBe('shows-data');
      expect((await prisma.activationEvent.findMany({ where: { organisationId: id } })).map((e) => e.occurredAt)).toEqual([first]);
    });
  });
});
