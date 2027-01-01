// The setup checklist on the dashboard (F6): four steps from a new
// organisation to one that reads its own numbers. The first three are the
// activation steps Koora records anyway (F1.7), so nothing is tracked twice.

import { canManage, type WidgetInstance } from '@koora/agent';
import { CUSTOM_CARD_PRESETS, getDataQuality, type QualityIssue, type QualityIssueKind } from '@koora/analytics';
import { prisma, recordActivation, type ActivationStep } from '@koora/db';
import type { SessionUser } from '@/lib/agent/session';
import { fileDeleted } from '@/lib/imports';

export interface SetupLink {
  label: string;
  href: string;
}

export interface SetupStep {
  key: 'connect' | 'columns' | 'numbers' | 'invite';
  title: string;
  done: boolean;
  /** What happens next. Null once the step is done. */
  note: string | null;
  link: SetupLink | null;
  /** Something a person can put right, whether or not the step is done. */
  problem: { text: string; link: SetupLink } | null;
}

export interface SetupView {
  steps: SetupStep[];
  /** Koora is reading or importing something now, so a step can tick itself off at any moment. */
  working: boolean;
}

/** A source and its latest import, as far as setup needs to know them. */
export interface SetupSource {
  name: string;
  kind: string;
  status: string;
  /** Koora suggested what its columns hold, and nobody has confirmed it. */
  unconfirmed: boolean;
  /** Connected in the last few minutes, so its first read may only be waiting its turn. */
  justConnected: boolean;
  run: {
    id: string;
    status: 'QUEUED' | 'PROCESSING' | 'MAPPED_PENDING' | 'COMPLETE' | 'FAILED';
    rowsTotal: number | null;
    rowsFailed: number | null;
    /** The workbook it is a tab of (F4). */
    workbook: string | null;
    /** Its file was deleted before anyone imported it (F3.9). */
    expired: boolean;
  } | null;
}

/**
 * The dashboard on screen: whether any of its cards reads something the
 * organisation has. Left out when its cards were drawn before the data came in.
 */
export type OpenDashboard = 'shows-data' | 'other-data' | 'empty';

export interface SetupFacts {
  reached: ReadonlySet<ActivationStep>;
  /** Newest first. */
  sources: SetupSource[];
  /** What the data quality report found. Empty until something was imported. */
  issues: Pick<QualityIssue, 'kind' | 'count'>[];
  /** Someone else belongs to the organisation, or has been invited. */
  invited: boolean;
  /** The latest person invited, when their invitation ran out and nobody else has joined. */
  lapsedInvite: string | null;
  open?: OpenDashboard;
}

/** How long a new source may wait for its first read before it counts as never started. */
const FIRST_READ_MS = 10 * 60_000;

const number = (n: number) => n.toLocaleString('en-GB');
const shorten = (name: string) => (name.length > 40 ? `${name.slice(0, 39).trimEnd()}…` : name);

// ── 1. Connect your data ─────────────────────────────────────────────────────

function connectStep({ reached, sources }: SetupFacts): SetupStep {
  // A source that was deleted before anything came from it leaves the step open again.
  const done = reached.has('SOURCE_CONNECTED') && (sources.length > 0 || reached.has('IMPORT_COMPLETED'));
  return {
    key: 'connect',
    title: 'Connect your data',
    done,
    note: done ? null : 'Upload a spreadsheet, or connect your HR system.',
    link: done ? null : { label: 'Connect data', href: '/data-sources' },
    problem: null,
  };
}

// ── 2. Check the columns ─────────────────────────────────────────────────────

type Stage = { is: 'waiting' | 'working' | 'unfinished' | 'failed'; text: string; link: SetupLink };

/** Where one source stands before anything was imported from it. */
function stageOf({ name: fullName, kind, status, unconfirmed, justConnected, run }: SetupSource): Stage {
  const name = shorten(fullName);
  const sources = '/data-sources';
  if (run) {
    const page = run.workbook ? `/imports/workbook/${run.workbook}` : `/imports/${run.id}`;
    const why = { label: 'See why', href: `/imports/${run.id}` };
    switch (run.status) {
      case 'QUEUED':
      case 'PROCESSING':
        return { is: 'working', text: `Koora is reading ${name}.`, link: { label: 'See progress', href: page } };
      case 'MAPPED_PENDING':
        return run.expired
          ? { is: 'failed', text: `${name} was deleted before it was imported. Upload it again.`, link: { label: 'Upload', href: sources } }
          : { is: 'waiting', text: name, link: { label: 'Check columns', href: run.workbook ? page : `${page}/map` } };
      case 'FAILED':
        return { is: 'failed', text: `${name} could not be read.`, link: why };
      case 'COMPLETE':
        return { is: 'failed', text: `No rows came in from ${name}.`, link: why };
    }
  }
  if (unconfirmed) return { is: 'waiting', text: name, link: { label: 'Check columns', href: sources } };
  if (status === 'ERROR') return { is: 'failed', text: `${name} could not be read.`, link: { label: 'See why', href: sources } };
  if (kind === 'PUSH_API') {
    return { is: 'unfinished', text: `${name} is waiting for the first rows from your own system.`, link: { label: 'Open Data Sources', href: sources } };
  }
  // Greenhouse and BambooHR have no columns to check: their first read starts as they are connected.
  if (kind === 'GREENHOUSE' || kind === 'BAMBOOHR') {
    const link = { label: 'Open Data Sources', href: sources };
    return justConnected
      ? { is: 'working', text: `Koora is about to read ${name}.`, link }
      : { is: 'unfinished', text: `${name} is connected but has not been read yet. Use Sync now on Data Sources.`, link };
  }
  return { is: 'unfinished', text: `Finish setting up ${name} on Data Sources.`, link: { label: 'Carry on', href: sources } };
}

function columnsStep({ reached, sources }: SetupFacts): SetupStep & { working: boolean } {
  const step = { key: 'columns' as const, title: 'Check the columns', note: null, link: null, problem: null, working: false };

  if (reached.has('IMPORT_COMPLETED')) {
    const partly = sources.find((s) => s.run?.status === 'COMPLETE' && (s.run.rowsFailed ?? 0) > 0);
    if (!partly) return { ...step, done: true };
    const failed = partly.run!.rowsFailed!;
    const rows = partly.run!.rowsTotal ? `${number(failed)} of ${number(partly.run!.rowsTotal)} rows` : `${number(failed)} ${failed === 1 ? 'row' : 'rows'}`;
    return {
      ...step,
      done: true,
      problem: { text: `${rows} of ${shorten(partly.name)} did not come in.`, link: { label: 'See which', href: `/imports/${partly.run!.id}` } },
    };
  }

  const stages = sources.map(stageOf);
  const first = (is: Stage['is']) => stages.find((s) => s.is === is);
  const failed = first('failed');
  const open = { ...step, done: false, problem: failed ? { text: failed.text, link: failed.link } : null };

  const waiting = stages.filter((s) => s.is === 'waiting');
  if (waiting.length > 0) {
    // The tabs of a workbook share one page. Anything else is listed on Data Sources.
    const onePage = new Set(waiting.map((s) => s.link.href)).size === 1;
    const more = waiting.length - 1;
    return {
      ...open,
      note: more > 0 ? `${waiting[0]!.text} and ${number(more)} more are ready for you to check.` : `${waiting[0]!.text} is ready for you to check.`,
      link: onePage ? waiting[0]!.link : { label: 'Check columns', href: '/data-sources' },
      working: Boolean(first('working')),
    };
  }
  const next = first('working') ?? first('unfinished');
  if (next) return { ...open, note: next.text, link: next.link, working: next.is === 'working' };
  return { ...open, note: failed ? null : 'Koora suggests what each column holds, and you confirm it.' };
}

// ── 3. See your numbers ──────────────────────────────────────────────────────

/** Problems that make a number wrong, the worst first. */
const DATA_PROBLEMS: [QualityIssueKind, (n: number) => string][] = [
  ['missing_start_date', (n) => `${n === 1 ? '1 person has' : `${number(n)} people have`} no start date, so they are left out of headcount.`],
  ['duplicate_employee', (n) => `${number(n)} records look like the same people more than once, so headcount may be too high.`],
  ['unmapped_value', () => 'Some columns or values could not be read, so some breakdowns are incomplete.'],
];

function dataProblem(issues: SetupFacts['issues']): SetupStep['problem'] {
  const found = issues.filter((i) => i.count > 0);
  for (const [kind, say] of DATA_PROBLEMS) {
    const issue = found.find((i) => i.kind === kind);
    if (issue) {
      const label = found.length > 2 ? `See all ${found.length} problems` : found.length === 2 ? 'See both problems' : 'Fix it';
      return { text: say(issue.count), link: { label, href: '/data-quality' } };
    }
  }
  return null;
}

const DATA_IS_IN: Record<'other-data' | 'empty', string> = {
  empty: 'Your data is in. Add cards to see it, starting with the template below.',
  'other-data': 'Your data is in, but no card here uses it. Ask Koora for one, or start a dashboard from a template.',
};

function numbersStep({ reached, issues, open }: SetupFacts): SetupStep {
  const imported = reached.has('IMPORT_COMPLETED');
  const step = { key: 'numbers' as const, title: 'See your numbers', note: null, link: null, problem: imported ? dataProblem(issues) : null };
  if (reached.has('DASHBOARD_VIEWED')) return { ...step, done: true };
  if (!imported) return { ...step, done: false, note: 'Your dashboard fills in once your data is in.' };
  if (open === 'empty' || open === 'other-data') return { ...step, done: false, note: DATA_IS_IN[open] };
  return { ...step, done: false, note: 'Your data is in.', link: { label: 'Show my numbers', href: '/dashboard' } };
}

// ── 4. Invite someone ────────────────────────────────────────────────────────

function inviteStep({ invited, lapsedInvite }: SetupFacts): SetupStep {
  const href = '/settings?tab=members';
  return {
    key: 'invite',
    title: 'Invite someone',
    done: invited,
    note: invited ? null : 'Add a colleague, and choose what they can see and change.',
    link: invited ? null : { label: 'Invite', href },
    problem: lapsedInvite ? { text: `The invitation to ${lapsedInvite} ran out before it was used.`, link: { label: 'Send it again', href } } : null,
  };
}

/** The checklist for these facts, or null when every step is done. */
export function setupView(facts: SetupFacts): SetupView | null {
  const { working, ...columns } = columnsStep(facts);
  const steps = [connectStep(facts), columns, numbersStep(facts), inviteStep(facts)];
  return steps.every((s) => s.done) ? null : { steps, working };
}

// ── Reading the facts ────────────────────────────────────────────────────────

async function readFacts(organisationId: string, now: Date): Promise<Omit<SetupFacts, 'issues' | 'open'>> {
  const [events, sources, members, invites] = await Promise.all([
    prisma.activationEvent.findMany({ where: { organisationId }, select: { step: true } }),
    prisma.dataSource.findMany({
      where: { organisationId },
      orderBy: { createdAt: 'desc' },
      select: {
        name: true,
        kind: true,
        status: true,
        createdAt: true,
        fieldMappings: { select: { confirmedByUser: true } },
        importRuns: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, rowsTotal: true, rowsFailed: true, metadata: true } },
      },
    }),
    prisma.membership.count({ where: { organisationId } }),
    prisma.invite.findMany({ where: { organisationId, revokedAt: null }, orderBy: { createdAt: 'desc' }, select: { email: true, acceptedAt: true, expiresAt: true } }),
  ]);
  const alone = members < 2 && invites.every((i) => !i.acceptedAt && i.expiresAt <= now);
  return {
    reached: new Set(events.map((e) => e.step)),
    sources: sources.map(({ fieldMappings, importRuns: [run], createdAt, ...source }) => ({
      ...source,
      justConnected: now.getTime() - createdAt.getTime() < FIRST_READ_MS,
      unconfirmed: fieldMappings.length > 0 && !fieldMappings.some((m) => m.confirmedByUser),
      run: run
        ? {
            id: run.id,
            status: run.status,
            rowsTotal: run.rowsTotal,
            rowsFailed: run.rowsFailed,
            workbook: (run.metadata as { workbook?: string } | null)?.workbook ?? null,
            expired: fileDeleted(run.metadata),
          }
        : null,
    })),
    invited: members > 1 || invites.length > 0,
    lapsedInvite: alone ? (invites[0]?.email ?? null) : null,
  };
}

async function loadSetup(organisationId: string, open?: OpenDashboard, now = new Date()): Promise<SetupView | null> {
  const facts = await readFacts(organisationId, now);
  // The quality report reads every person, so it is left until it is known to be needed.
  if (!setupView({ ...facts, issues: [] })) return null;
  const issues = facts.reached.has('IMPORT_COMPLETED') ? (await getDataQuality(organisationId, now)).issues : [];
  return setupView({ ...facts, issues, open });
}

const isHidden = async (user: SessionUser) =>
  Boolean(
    (await prisma.membership.findUnique({
      where: { userId_organisationId: { userId: user.id, organisationId: user.organisationId } },
      select: { setupHiddenAt: true },
    }))?.setupHiddenAt,
  );

/** The checklist to show on the dashboard. Null for Members and Viewers, when it was hidden, and when setup is done. */
export async function dashboardSetup(user: SessionUser, open: OpenDashboard): Promise<SetupView | null> {
  if (!canManage(user.role) || (await isHidden(user))) return null;
  return loadSetup(user.organisationId, open);
}

/** Where setup stands, and whether this person hid it. Callers check the role. */
export async function getSetup(user: SessionUser, open?: OpenDashboard): Promise<{ hidden: boolean; setup: SetupView | null }> {
  const [hidden, setup] = await Promise.all([isHidden(user), loadSetup(user.organisationId, open)]);
  return { hidden, setup };
}

/** Hides the checklist for this person in this organisation, or brings it back. False when they do not belong to it. */
export async function hideSetup(user: SessionUser, hidden: boolean): Promise<boolean> {
  const { count } = await prisma.membership.updateMany({
    where: { userId: user.id, organisationId: user.organisationId },
    data: { setupHiddenAt: hidden ? new Date() : null },
  });
  return count > 0;
}

// ── A dashboard with the organisation's own numbers ──────────────────────────

/** Built-in cards about hiring, and the records each one reads. Every other built-in card reads the people. */
const HIRING_CARDS: Record<string, string> = {
  'kpi-time-to-fill': 'pipelineRole',
  'kpi-offer-acceptance': 'offer',
  'chart-pipeline-funnel': 'application',
  'table-open-roles': 'pipelineRole',
};

/** The kind of record a card reads: employee, pipelineRole, application, offer, or a dataset's key. */
function cardReads({ widgetType, config }: WidgetInstance): string | undefined {
  if (widgetType !== 'custom-card') return HIRING_CARDS[widgetType] ?? 'employee';
  const metric = config.metricConfig ?? CUSTOM_CARD_PRESETS[config.metricKey ?? 'active-headcount']?.config;
  return metric?.field.split('.')[0];
}

/** The kinds of record the organisation has any of. */
async function recordsHeld(organisationId: string): Promise<Set<string>> {
  const any = { where: { organisationId }, select: { id: true } };
  const [employee, pipelineRole, application, offer, datasets] = await Promise.all([
    prisma.employee.findFirst(any),
    prisma.pipelineRole.findFirst(any),
    prisma.application.findFirst({ where: { pipelineRole: { organisationId } }, select: { id: true } }),
    prisma.offer.findFirst(any),
    prisma.dataset.findMany({ where: { organisationId, rows: { some: {} } }, select: { key: true } }),
  ]);
  const held = { employee, pipelineRole, application, offer };
  return new Set([...Object.entries(held).flatMap(([kind, row]) => (row ? [kind] : [])), ...datasets.map((d) => d.key)]);
}

/**
 * Someone opened a dashboard. Records the first time one shows the
 * organisation's own numbers: a page of zeros before the data is in, or of
 * cards about something else, is not what a new organisation came for.
 */
export async function openedDashboard(organisationId: string, widgets: WidgetInstance[]): Promise<OpenDashboard> {
  const seen = await prisma.activationEvent.findUnique({
    where: { organisationId_step: { organisationId, step: 'DASHBOARD_VIEWED' } },
    select: { id: true },
  });
  if (seen) return 'shows-data';
  if (widgets.length === 0) return 'empty';
  const held = await recordsHeld(organisationId);
  if (!widgets.some((w) => held.has(cardReads(w) ?? ''))) return 'other-data';
  await recordActivation(prisma, organisationId, 'DASHBOARD_VIEWED');
  return 'shows-data';
}
