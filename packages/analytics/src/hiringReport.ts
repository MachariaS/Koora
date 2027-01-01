// The weekly hiring report (F7): open roles, new applications, candidates at
// each stage, offers and roles filled, each next to the week before.
//
// Applications, offers and filled roles carry dates, so any week can be counted
// at any time. Open roles and the candidates on them describe a moment, and
// Koora holds only how things are now. The worker therefore keeps a count
// whenever they change (HiringSnapshot), and a report looks up the one from a
// week earlier. Until there is one, the report says so instead of guessing.
//
// Job titles are in the report. People are not.

import { prisma } from '@koora/db';
import type { Prisma } from '@prisma/client';
import { shiftPeriod, type ReportPeriod } from './reportPeriods';
import type { HiringReport, ReportFigure, ReportRole } from './reports';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Counts are kept a little over a year, enough to look back at any week of the last twelve months. */
const KEEP_MS = 400 * DAY_MS;

/** The longest list of open roles in a report, those without candidates first. */
export const REPORT_ROLE_LIMIT = 60;

export interface StageCount {
  stage: string;
  count: number;
}

/** The pipeline at one moment. Counts only. */
export interface HiringState {
  openRoles: number;
  openPositions: number;
  /** Null while the organisation has no applications at all: then Koora cannot tell. */
  rolesWithoutCandidates: number | null;
  /** Active applications for open roles, in pipeline order. Null for the same reason. */
  stages: StageCount[] | null;
}

// ── Stages ───────────────────────────────────────────────────────────────────

// Each system names its stages its own way and few say which comes first. These
// only decide the order a list is shown in, never what is counted. The last one
// that matches wins: "Phone interview" is an interview.
const STAGE_ORDER: RegExp[] = [
  /sourc|\blead|prospect/i,
  /appl(y|ied|ication)|\bnew\b|inbox|received|submitted/i,
  /review|short.?list|long.?list|\bcv\b|r[eé]sum[eé]/i,
  /screen|phone|\bintro/i,
  /assess|\btests?\b|\btask|\bcase\b|exercise|technical/i,
  /interview/i,
  /panel|\bfinal\b|on.?site/i,
  /referenc|background|\bchecks?\b/i,
  /offer/i,
  /\bhired\b|placed|onboard/i,
];

const stageRank = (stage: string): number => {
  for (let i = STAGE_ORDER.length - 1; i >= 0; i--) if (STAGE_ORDER[i]!.test(stage)) return i;
  return STAGE_ORDER.length;
};

/** Stages from first to last, and any Koora does not recognise after them. Pure. */
export function inPipelineOrder<T extends StageCount>(stages: readonly T[]): T[] {
  return [...stages].sort((a, b) => {
    const rank = stageRank(a.stage) - stageRank(b.stage);
    if (rank) return rank;
    return (stageRank(a.stage) === STAGE_ORDER.length ? b.count - a.count : 0) || a.stage.localeCompare(b.stage, 'en', { numeric: true });
  });
}

// ── The pipeline now ─────────────────────────────────────────────────────────

interface OpenRole {
  id: string;
  title: string;
  department: string | null;
  openings: number;
  openedAt: Date | null;
  active: number;
}

/** Open roles, and the active candidates on them, as they are now. */
async function readPipeline(organisationId: string): Promise<{ state: HiringState; roles: OpenRole[] }> {
  const [roles, active, anyApplication] = await Promise.all([
    prisma.pipelineRole.findMany({
      where: { organisationId, status: 'OPEN' },
      select: { id: true, title: true, department: true, openings: true, openedAt: true },
    }),
    prisma.application.groupBy({
      by: ['pipelineRoleId', 'stage'],
      where: { status: 'ACTIVE', pipelineRole: { organisationId, status: 'OPEN' } },
      _count: { id: true },
    }),
    prisma.application.findFirst({ where: { pipelineRole: { organisationId } }, select: { id: true } }),
  ]);

  const perRole = new Map<string, number>();
  const perStage = new Map<string, number>();
  for (const { pipelineRoleId, stage, _count } of active) {
    const name = stage.trim() || 'No stage';
    perRole.set(pipelineRoleId, (perRole.get(pipelineRoleId) ?? 0) + _count.id);
    perStage.set(name, (perStage.get(name) ?? 0) + _count.id);
  }
  const open = roles.map((r) => ({ ...r, active: perRole.get(r.id) ?? 0 }));
  return {
    roles: open,
    state: {
      openRoles: open.length,
      openPositions: open.reduce((n, r) => n + r.openings, 0),
      rolesWithoutCandidates: anyApplication ? open.filter((r) => r.active === 0).length : null,
      stages: anyApplication ? inPipelineOrder([...perStage].map(([stage, count]) => ({ stage, count }))) : null,
    },
  };
}

/** What a saved state says, whatever order the database gives its keys in. */
const fingerprint = (s: HiringState) => JSON.stringify([s.openRoles, s.openPositions, s.rolesWithoutCandidates, s.stages?.map((x) => [x.stage, x.count]) ?? null]);

/**
 * Looks at one organisation's pipeline and keeps the counts if they changed.
 * Nothing is written otherwise: the last row still describes it.
 */
export async function recordHiringState(organisationId: string, now = new Date()): Promise<boolean> {
  const { state } = await readPipeline(organisationId);
  const last = await prisma.hiringSnapshot.findFirst({ where: { organisationId }, orderBy: { takenAt: 'desc' }, select: { state: true } });
  if (last && fingerprint(last.state as unknown as HiringState) === fingerprint(state)) return false;
  await prisma.hiringSnapshot.create({ data: { organisationId, takenAt: now, state: state as unknown as Prisma.InputJsonValue } });
  await prisma.hiringSnapshot.deleteMany({ where: { organisationId, takenAt: { lt: new Date(now.getTime() - KEEP_MS) } } });
  return true;
}

/** The pipeline as it was at a moment: the last change seen by then. Null before Koora began keeping it. */
async function pipelineAt(organisationId: string, at: Date): Promise<HiringState | null> {
  const row = await prisma.hiringSnapshot.findFirst({
    where: { organisationId, takenAt: { lte: at } },
    orderBy: { takenAt: 'desc' },
    select: { state: true },
  });
  return (row?.state as unknown as HiringState | undefined) ?? null;
}

// ── The report ───────────────────────────────────────────────────────────────

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const total = (s: HiringState | null) => s?.stages?.reduce((n, x) => n + x.count, 0) ?? null;

/**
 * One week of hiring. `now` is the clock where the report is read, which says
 * whether the week has ended; `at` is the moment itself.
 */
export async function buildHiringReport(
  organisationId: string,
  base: Pick<HiringReport, 'key' | 'title' | 'cadence'>,
  period: ReportPeriod,
  now: Date,
  at: Date,
): Promise<HiringReport> {
  const previous = shiftPeriod('week', period, -1);
  const asOf = period.to > now ? now : period.to;
  // A moment as the clock showed it where the report is read, and the reverse.
  const shift = now.getTime() - at.getTime();
  const onClock = (d: Date) => new Date(d.getTime() + shift);
  const day = (d: Date) => onClock(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const week = { gte: period.from, lte: asOf };
  const before = { gte: previous.from, lte: previous.to };
  const applications = { pipelineRole: { organisationId } };

  // ── Counted by date ──
  const [newApplications, newBefore, made, madeBefore, accepted, acceptedBefore, filled, filledBefore] = await Promise.all([
    prisma.application.count({ where: { ...applications, appliedAt: week } }),
    prisma.application.count({ where: { ...applications, appliedAt: before } }),
    prisma.offer.count({ where: { organisationId, extendedAt: week } }),
    prisma.offer.count({ where: { organisationId, extendedAt: before } }),
    prisma.offer.count({ where: { organisationId, status: 'ACCEPTED', respondedAt: week } }),
    prisma.offer.count({ where: { organisationId, status: 'ACCEPTED', respondedAt: before } }),
    prisma.pipelineRole.count({ where: { organisationId, status: 'FILLED', filledAt: week } }),
    prisma.pipelineRole.count({ where: { organisationId, status: 'FILLED', filledAt: before } }),
  ]);

  // ── As it was at a moment ──
  // The week that runs, and the one just ended, are described by today: a sheet
  // read on Monday morning holds what happened on Friday. Older weeks by the
  // count kept at their end.
  const recent = now.getTime() - period.to.getTime() < WEEK_MS;
  const countedAt = recent ? at : new Date(period.to.getTime() - shift);
  const comparedAt = new Date(countedAt.getTime() - WEEK_MS);
  const live = recent ? await readPipeline(organisationId) : null;
  const state = live?.state ?? (await pipelineAt(organisationId, countedAt));
  const earlier = state && (await pipelineAt(organisationId, comparedAt));

  const [undatedApplications, undatedAcceptances, undatedFilled, activeElsewhere, anyApplication, anyOffer, newPerRole, sources, firstSnapshot] = await Promise.all([
    prisma.application.count({ where: { ...applications, appliedAt: null } }),
    prisma.offer.count({ where: { organisationId, status: 'ACCEPTED', respondedAt: null } }),
    prisma.pipelineRole.count({ where: { organisationId, status: 'FILLED', filledAt: null } }),
    live ? prisma.application.count({ where: { status: 'ACTIVE', pipelineRole: { organisationId, status: { not: 'OPEN' } } } }) : 0,
    prisma.application.findFirst({ where: applications, select: { id: true } }),
    prisma.offer.findFirst({ where: { organisationId }, select: { id: true } }),
    live ? prisma.application.groupBy({ by: ['pipelineRoleId'], where: { appliedAt: week, pipelineRole: { organisationId, status: 'OPEN' } }, _count: { id: true } }) : [],
    prisma.dataSource.findMany({
      where: { organisationId, lastSyncedAt: { not: null }, OR: [{ pipelineRoles: { some: {} } }, { applications: { some: {} } }, { offers: { some: {} } }] },
      select: { lastSyncedAt: true },
    }),
    prisma.hiringSnapshot.findFirst({ where: { organisationId }, orderBy: { takenAt: 'asc' }, select: { takenAt: true } }),
  ]);

  const known = <T>(exists: unknown, value: T): T | null => (exists ? value : null);
  const figures: ReportFigure[] = [
    { key: 'openRoles', label: 'Open roles', format: 'number', moment: true, value: state?.openRoles ?? null, previous: earlier?.openRoles ?? null, formula: 'Roles that are open. A role that hires several people counts once; positions count each of them.' },
    { key: 'newApplications', label: 'New applications', format: 'number', value: known(anyApplication, newApplications), previous: known(anyApplication, newBefore), formula: 'Applications with an applied date in the week, whatever became of them since.' },
    { key: 'activeCandidates', label: 'Active candidates', format: 'number', moment: true, value: total(state), previous: total(earlier), formula: 'Active applications for open roles. Someone who applied for two roles counts twice.' },
    { key: 'rolesWithoutCandidates', label: 'Roles without candidates', format: 'number', moment: true, value: state?.rolesWithoutCandidates ?? null, previous: earlier?.rolesWithoutCandidates ?? null, formula: 'Open roles without a single active application.' },
    { key: 'offersMade', label: 'Offers made', format: 'number', value: known(anyOffer, made), previous: known(anyOffer, madeBefore), formula: 'Offers sent in the week.' },
    { key: 'offersAccepted', label: 'Offers accepted', format: 'number', value: known(anyOffer, accepted), previous: known(anyOffer, acceptedBefore), formula: 'Offers accepted in the week, whenever they were made.' },
    { key: 'rolesFilled', label: 'Roles filled', format: 'number', value: filled, previous: filledBefore, formula: 'Roles marked filled in the week.' },
  ];

  const stages =
    state?.stages &&
    inPipelineOrder(
      [...new Set([...state.stages, ...(earlier?.stages ?? [])].map((s) => s.stage))].map((stage) => ({
        stage,
        count: state.stages!.find((s) => s.stage === stage)?.count ?? 0,
        previous: earlier?.stages ? (earlier.stages.find((s) => s.stage === stage)?.count ?? 0) : null,
      })),
    );

  const fresh = new Map(newPerRole.map((r) => [r.pipelineRoleId, r._count.id]));
  const roles: ReportRole[] | null =
    live &&
    live.roles
      .map((r) => ({
        title: r.title,
        department: r.department?.trim() || null,
        positions: r.openings,
        daysOpen: r.openedAt && r.openedAt <= at ? Math.floor((at.getTime() - r.openedAt.getTime()) / DAY_MS) : null,
        newApplications: known(anyApplication, fresh.get(r.id) ?? 0),
        active: known(anyApplication, r.active),
      }))
      .sort((a, b) => Number(b.active === 0) - Number(a.active === 0) || (b.daysOpen ?? -1) - (a.daysOpen ?? -1) || a.title.localeCompare(b.title))
      .slice(0, REPORT_ROLE_LIMIT);

  // ── What the reader should know ──
  const notes: string[] = [];
  const readAt = sources.reduce<Date | null>((latest, s) => (!latest || s.lastSyncedAt! > latest ? s.lastSyncedAt : latest), null);
  if (readAt && readAt.getTime() < asOf.getTime() - DAY_MS) {
    notes.push(`The hiring data was last read on ${day(readAt)}, so anything that happened after that is missing.`);
  }
  if (!anyApplication) notes.push('There are no applications in Koora yet, so new applications and candidates are left out.');
  if (!anyOffer) notes.push('There are no offers in Koora yet, so offers are left out.');
  if (!state) notes.push(`Open roles and candidates are left out of this week. ${firstSnapshot ? `Koora began keeping them on ${day(firstSnapshot.takenAt)}.` : 'Koora had not begun keeping them.'}`);
  else if (!earlier) notes.push(`Koora began keeping open roles and candidates on ${day(firstSnapshot?.takenAt ?? at)}, so there is nothing from a week earlier to compare them with yet.`);
  if (undatedApplications) notes.push(`${count(undatedApplications, 'application has', 'applications have')} no applied date, so ${undatedApplications === 1 ? 'it is' : 'they are'} not counted as new in any week.`);
  if (undatedAcceptances) notes.push(`${count(undatedAcceptances, 'accepted offer has', 'accepted offers have')} no answer date, so ${undatedAcceptances === 1 ? 'it is' : 'they are'} not counted as accepted in any week.`);
  if (undatedFilled) notes.push(`${count(undatedFilled, 'filled role has', 'filled roles have')} no filled date, so ${undatedFilled === 1 ? 'it is' : 'they are'} not counted as filled in any week.`);
  if (activeElsewhere) notes.push(`${count(activeElsewhere, 'application is', 'applications are')} still marked active on roles that are filled, closed or on hold. ${activeElsewhere === 1 ? 'It is' : 'They are'} not counted as active candidates.`);

  return {
    ...base,
    period,
    previousLabel: previous.label,
    inProgress: period.to > now,
    asOf,
    figures,
    hiring: { countedAt: onClock(countedAt), comparedAt: earlier ? onClock(comparedAt) : null, openPositions: state?.openPositions ?? null, stages: stages ?? null, roles },
    notes,
  };
}
