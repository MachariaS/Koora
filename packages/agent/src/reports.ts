// Scheduled reports (D4): Draft → Approved → Sent. A run freezes a report's
// figures when it is prepared, an Owner or Admin reviews it, and the worker
// emails it. Everything here is scoped to one organisation.

import { memberOfOrganisation, prisma } from '@koora/db';
import { Prisma, type ReportRun, type ReportRunStatus, type ReportSchedule } from '@prisma/client';
import { REPORTS, buildReport, hasReportData, isReportKey, latestCompletePeriod, parseReportPeriod, weekdayOf, type ReportCadence, type ReportData, type ReportKey, type ReportPeriod } from '@koora/analytics';
import { VersionError } from './versions';
import { REPORT_SECTIONS, draftCommentary, ruleCommentary, sectionsOf, type ReportCommentary, type ReportSection } from './reportCommentary';

export const REPORT_MAX_RECIPIENTS = 20;

export interface ReportRecipient {
  email: string;
  /** External people get the PDF only, never a link into Koora. */
  kind: 'member' | 'external';
}

/** The agency that manages an organisation (F4.2). Its name and logo go at the top of the organisation's reports. */
export interface ReportAgency {
  name: string;
  logoUrl: string | null;
}

/** Frozen figures, when they were worked out, and who prepared them. `agency` is missing in reports from before F7. */
export type FrozenReport = ReportData & { builtAt: Date; agency?: ReportAgency | null };

export interface ReportRunView {
  id: string;
  reportKey: ReportKey;
  title: string;
  periodKey: string;
  periodLabel: string;
  status: ReportRunStatus;
  revision: number;
  commentary: ReportCommentary;
  hiddenSections: ReportSection[];
  recipients: ReportRecipient[];
  deliveredTo: string[];
  scheduled: boolean;
  approvedByLabel: string | null;
  approvedAt: Date | null;
  sentAt: Date | null;
  lastStatus: string | null;
  createdAt: Date;
}

// ── Time ────────────────────────────────────────────────────────────────────

/** Throws when the runtime does not know the time zone. */
export function checkTimezone(timezone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    throw new VersionError('Choose a valid time zone.');
  }
}

/** The wall clock in a time zone, as a Date whose own fields read that time. Pure. */
export function wallClock(timezone: string, at: Date): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  return new Date(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** The instant a time zone's clock shows this date and hour. Pure. */
function instantAt(timezone: string, year: number, month: number, day: number, hour: number): Date {
  const wanted = Date.UTC(year, month, day, hour);
  let guess = wanted;
  // Two passes settle the offset, including across a clock change.
  for (let i = 0; i < 2; i++) {
    const w = wallClock(timezone, new Date(guess));
    guess += wanted - Date.UTC(w.getFullYear(), w.getMonth(), w.getDate(), w.getHours(), w.getMinutes(), w.getSeconds());
  }
  return new Date(guess);
}

/**
 * The first run strictly after `from`, at `hour` in the time zone: `day` days
 * into a month or quarter, or on that day of the week (1 = Monday). Pure.
 */
export function nextReportTime(cadence: ReportCadence, schedule: { day: number; hour: number; timezone: string }, from: Date): Date {
  const local = wallClock(schedule.timezone, from);
  if (cadence === 'week') {
    const first = local.getDate() + ((schedule.day - weekdayOf(local) + 7) % 7);
    for (let i = 0; ; i++) {
      const at = instantAt(schedule.timezone, local.getFullYear(), local.getMonth(), first + i * 7, schedule.hour);
      if (at > from) return at;
    }
  }
  const step = cadence === 'month' ? 1 : 3;
  const start = Math.floor(local.getMonth() / step) * step;
  for (let i = 0; ; i++) {
    const at = instantAt(schedule.timezone, local.getFullYear(), start + i * step, schedule.day, schedule.hour);
    if (at > from) return at;
  }
}

/** The first time the time zone's clock shows `hour` strictly after `from`. Pure. */
export function nextDailyTime(timezone: string, hour: number, from: Date): Date {
  const local = wallClock(timezone, from);
  for (let i = 0; ; i++) {
    const at = instantAt(timezone, local.getFullYear(), local.getMonth(), local.getDate() + i, hour);
    if (at > from) return at;
  }
}

// ── Recipients ──────────────────────────────────────────────────────────────

async function memberEmails(organisationId: string): Promise<Array<{ email: string; name: string | null }>> {
  return prisma.user.findMany({ where: memberOfOrganisation(organisationId), select: { email: true, name: true }, orderBy: { email: 'asc' } });
}

async function toRecipients(organisationId: string, emails: string[]): Promise<ReportRecipient[]> {
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  if (unique.length > REPORT_MAX_RECIPIENTS) throw new VersionError(`A report can go to at most ${REPORT_MAX_RECIPIENTS} people.`);
  const members = new Set((await memberEmails(organisationId)).map((m) => m.email.toLowerCase()));
  return unique.map((email) => ({ email, kind: members.has(email) ? 'member' : 'external' }));
}

function readRecipients(value: Prisma.JsonValue): ReportRecipient[] {
  return Array.isArray(value) ? (value as unknown as ReportRecipient[]) : [];
}

/**
 * Who a report goes to now. Someone added as a member who has since left the
 * organisation is dropped; anyone who is a member today may get a link.
 */
export async function currentRecipients(organisationId: string, recipients: ReportRecipient[]): Promise<ReportRecipient[]> {
  const members = new Set((await memberEmails(organisationId)).map((m) => m.email.toLowerCase()));
  return recipients
    .filter((r) => r.kind === 'external' || members.has(r.email))
    .map((r) => ({ email: r.email, kind: members.has(r.email) ? 'member' : 'external' }));
}

// ── Schedules ───────────────────────────────────────────────────────────────

export interface ReportScheduleInput {
  enabled: boolean;
  day: number;
  hour: number;
  timezone: string;
  recipients: string[];
  needsApproval: boolean;
}

export interface ReportScheduleView extends ReportScheduleInput {
  nextRunAt: string | null;
  lastStatus: string | null;
  members: Array<{ email: string; name: string | null }>;
}

async function scheduleView(organisationId: string, reportKey: ReportKey, row: ReportSchedule | null): Promise<ReportScheduleView> {
  const members = await memberEmails(organisationId);
  const organisation = row ? null : await prisma.organisation.findUnique({ where: { id: organisationId }, select: { timezone: true, weekStart: true } });
  return {
    enabled: row?.enabled ?? false,
    // A weekly report goes out the morning after its week has ended.
    day: row?.day ?? (REPORTS[reportKey].cadence === 'week' ? (organisation?.weekStart ?? 1) : 3),
    hour: row?.hour ?? 8,
    timezone: row?.timezone ?? organisation?.timezone ?? 'UTC',
    recipients: row ? readRecipients(row.recipients).map((r) => r.email) : [],
    needsApproval: row?.needsApproval ?? true,
    nextRunAt: row?.enabled ? (row.nextRunAt?.toISOString() ?? null) : null,
    lastStatus: row?.lastStatus ?? null,
    members,
  };
}

export async function getReportSchedule(organisationId: string, reportKey: ReportKey): Promise<ReportScheduleView> {
  return scheduleView(organisationId, reportKey, await prisma.reportSchedule.findUnique({ where: { organisationId_reportKey: { organisationId, reportKey } } }));
}

export async function saveReportSchedule(organisationId: string, userId: string, reportKey: ReportKey, input: ReportScheduleInput, now = new Date()): Promise<ReportScheduleView> {
  const recipients = await toRecipients(organisationId, input.recipients);
  if (input.enabled && recipients.length === 0) throw new VersionError('Choose at least one recipient.');
  const { cadence } = REPORTS[reportKey];
  if (cadence === 'week' && input.day > 7) throw new VersionError('Choose a day of the week.');
  const timezone = checkTimezone(input.timezone);
  const data = {
    enabled: input.enabled,
    day: input.day,
    hour: input.hour,
    timezone,
    recipients: recipients as unknown as Prisma.InputJsonValue,
    needsApproval: input.needsApproval,
    nextRunAt: input.enabled ? nextReportTime(cadence, { ...input, timezone }, now) : null,
    updatedByUserId: userId,
  };
  const row = await prisma.reportSchedule.upsert({
    where: { organisationId_reportKey: { organisationId, reportKey } },
    create: { organisationId, reportKey, ...data },
    update: data,
  });
  return scheduleView(organisationId, reportKey, row);
}

/** The period a schedule reports on when it runs at `now`, by its own time zone's calendar. */
export function scheduledPeriod(reportKey: ReportKey, timezone: string, now: Date, weekStart?: number): ReportPeriod {
  return latestCompletePeriod(REPORTS[reportKey].cadence, wallClock(timezone, now), weekStart);
}

// ── Runs ────────────────────────────────────────────────────────────────────

/** Reads frozen figures back, with their dates. */
export function thawReport(value: Prisma.JsonValue): FrozenReport {
  const data = value as unknown as FrozenReport;
  return {
    ...data,
    asOf: new Date(data.asOf),
    builtAt: new Date(data.builtAt),
    period: { ...data.period, from: new Date(data.period.from), to: new Date(data.period.to) },
    ...(data.key === 'weekly-hiring'
      ? { hiring: { ...data.hiring, countedAt: new Date(data.hiring.countedAt), comparedAt: data.hiring.comparedAt && new Date(data.hiring.comparedAt) } }
      : {}),
  } as FrozenReport;
}

function toRunView(row: Omit<ReportRun, 'data'>): ReportRunView {
  const reportKey = row.reportKey as ReportKey;
  const { title, cadence } = REPORTS[reportKey];
  return {
    id: row.id,
    reportKey,
    title,
    periodKey: row.periodKey,
    periodLabel: parseReportPeriod(cadence, row.periodKey)?.label ?? row.periodKey,
    status: row.status,
    revision: row.revision,
    commentary: row.commentary as unknown as ReportCommentary,
    hiddenSections: row.hiddenSections.filter((s): s is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(s)),
    recipients: readRecipients(row.recipients),
    deliveredTo: row.deliveredTo,
    scheduled: row.scheduled,
    approvedByLabel: row.approvedByLabel,
    approvedAt: row.approvedAt,
    sentAt: row.sentAt,
    lastStatus: row.lastStatus,
    createdAt: row.createdAt,
  };
}

// Everything but the frozen figures, which lists do not need.
const RUN_FIELDS = {
  id: true, organisationId: true, reportKey: true, periodKey: true, status: true, commentary: true, hiddenSections: true, recipients: true,
  revision: true, deliveredTo: true, scheduled: true, approvedAt: true, approvedByLabel: true, sentAt: true, lastStatus: true, createdAt: true, updatedAt: true,
} satisfies Prisma.ReportRunSelect;

/** Prepared reports, newest first. Only Owners and Admins should ask for unsent ones. */
export async function listReportRuns(organisationId: string, options: { unsent: boolean; limit?: number }): Promise<ReportRunView[]> {
  const rows = await prisma.reportRun.findMany({
    where: { organisationId, reportKey: { in: Object.keys(REPORTS) }, status: options.unsent ? { in: ['DRAFT', 'APPROVED'] } : 'SENT' },
    orderBy: options.unsent ? { createdAt: 'desc' } : { sentAt: 'desc' },
    take: options.limit ?? 50,
    select: RUN_FIELDS,
  });
  return rows.map(toRunView);
}

export async function getReportRun(organisationId: string, id: string): Promise<{ run: ReportRunView; report: FrozenReport } | null> {
  const row = await prisma.reportRun.findFirst({ where: { id, organisationId } });
  return row && isReportKey(row.reportKey) ? { run: toRunView(row), report: thawReport(row.data) } : null;
}

/**
 * The organisation a prepared report belongs to, when it is another one this
 * person may read it in. Someone at an agency gets emails about several
 * clients, and a link opens while they are working in any of them.
 */
export async function findReportElsewhere(userId: string, id: string): Promise<{ organisationId: string; name: string } | null> {
  const row = await prisma.reportRun.findFirst({
    where: {
      id,
      OR: [
        { status: 'SENT', organisation: { memberships: { some: { userId } } } },
        { organisation: { memberships: { some: { userId, role: { in: ['OWNER', 'ADMIN'] } } } } },
      ],
    },
    select: { organisation: { select: { id: true, name: true } } },
  });
  return row ? { organisationId: row.organisation.id, name: row.organisation.name } : null;
}

/** Works a report out and freezes it. `now` is the clock where it is read, and `at` the moment itself. */
async function freeze(organisationId: string, reportKey: ReportKey, period: ReportPeriod, now: Date, at: Date, ai: boolean) {
  if (!(await hasReportData(organisationId, reportKey))) {
    throw new VersionError(`There ${reportKey === 'weekly-hiring' ? 'are no jobs' : 'is no employee data'} yet, so there is nothing to report.`);
  }
  const report = await buildReport(organisationId, reportKey, period, now, at);
  const commentary = ai ? await draftCommentary(organisationId, report) : ruleCommentary(report);
  const { managedBy } = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { managedBy: { select: { name: true, brandLogoUrl: true } } } });
  const agency: ReportAgency | null = managedBy && { name: managedBy.name, logoUrl: managedBy.brandLogoUrl };
  return {
    data: JSON.parse(JSON.stringify({ ...report, builtAt: new Date(), agency })) as Prisma.InputJsonValue,
    commentary: commentary as unknown as Prisma.InputJsonValue,
  };
}

/** What the clock shows where the organisation is. */
async function organisationClock(organisationId: string, at: Date): Promise<Date> {
  const { timezone } = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { timezone: true } });
  return wallClock(timezone, at);
}

/** Prepares a draft by hand, addressed to the schedule's recipients if there are any. */
export async function createReportDraft(organisationId: string, reportKey: ReportKey, periodKey: string, at = new Date()): Promise<ReportRunView> {
  const now = await organisationClock(organisationId, at);
  const period = parseReportPeriod(REPORTS[reportKey].cadence, periodKey, now);
  if (!period) throw new VersionError('Choose a period that has started.');
  const waiting = await prisma.reportRun.findFirst({ where: { organisationId, reportKey, periodKey: period.key, status: { not: 'SENT' } }, select: { id: true } });
  if (waiting) throw new VersionError(`${REPORTS[reportKey].title} for ${period.label} is already waiting. Open it from Reports.`, 409);
  const schedule = await prisma.reportSchedule.findUnique({ where: { organisationId_reportKey: { organisationId, reportKey } }, select: { recipients: true } });
  const frozen = await freeze(organisationId, reportKey, period, now, at, true);
  return toRunView(
    await prisma.reportRun.create({
      data: { organisationId, reportKey, periodKey: period.key, ...frozen, recipients: (schedule?.recipients ?? []) as Prisma.InputJsonValue },
    }),
  );
}

/**
 * Prepares the period a schedule is due for. Returns the run already there when
 * that period was prepared before, so a repeated job never makes a second one.
 * A schedule without approval gets the rules' wording: no one reads AI text
 * before it goes out, so none is used.
 */
export async function createScheduledRun(schedule: ReportSchedule, now = new Date()): Promise<{ run: ReportRunView; created: boolean }> {
  const { organisationId, needsApproval } = schedule;
  const reportKey = schedule.reportKey as ReportKey;
  const { weekStart } = await prisma.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { weekStart: true } });
  const period = scheduledPeriod(reportKey, schedule.timezone, now, weekStart);
  const existing = await prisma.reportRun.findFirst({ where: { organisationId, reportKey, periodKey: period.key }, orderBy: { createdAt: 'desc' } });
  if (existing) return { run: toRunView(existing), created: false };
  const frozen = await freeze(organisationId, reportKey, period, wallClock(schedule.timezone, now), now, needsApproval);
  const row = await prisma.reportRun.create({
    data: {
      organisationId,
      reportKey,
      periodKey: period.key,
      ...frozen,
      recipients: schedule.recipients as Prisma.InputJsonValue,
      scheduled: true,
      ...(needsApproval ? {} : { status: 'APPROVED' as const, approvedAt: now, approvedByLabel: 'Sent automatically' }),
    },
  });
  return { run: toRunView(row), created: true };
}

const CHANGED = 'Someone else changed this report while you had it open. Reload it and check again.';

/** Writes to a draft only if it is still the revision the person was looking at. */
async function changeDraft(organisationId: string, id: string, revision: number, data: Prisma.ReportRunUpdateManyMutationInput): Promise<ReportRunView> {
  const { count } = await prisma.reportRun.updateMany({
    where: { id, organisationId, status: 'DRAFT', revision },
    data: { ...data, revision: { increment: 1 } },
  });
  const now = await getReportRun(organisationId, id);
  if (!now) throw new VersionError('That report no longer exists.', 404);
  if (count === 0) throw new VersionError(now.run.status === 'DRAFT' ? CHANGED : 'This report has been approved, so it can no longer be edited.', 409);
  return now.run;
}

export interface ReportDraftPatch {
  summary?: string;
  notes?: Partial<Record<ReportSection, string>>;
  hiddenSections?: ReportSection[];
  recipients?: string[];
}

export async function updateReportDraft(organisationId: string, id: string, revision: number, patch: ReportDraftPatch): Promise<ReportRunView> {
  const current = await getReportRun(organisationId, id);
  if (!current) throw new VersionError('That report no longer exists.', 404);
  const { commentary, reportKey } = current.run;
  const notes = { ...commentary.notes };
  for (const section of sectionsOf(reportKey)) if (patch.notes?.[section] !== undefined) notes[section] = patch.notes[section];
  const next: ReportCommentary = { ...commentary, summary: patch.summary ?? commentary.summary, notes };
  return changeDraft(organisationId, id, revision, {
    commentary: next as unknown as Prisma.InputJsonValue,
    ...(patch.hiddenSections ? { hiddenSections: [...new Set(patch.hiddenSections)] } : {}),
    ...(patch.recipients ? { recipients: (await toRecipients(organisationId, patch.recipients)) as unknown as Prisma.InputJsonValue } : {}),
  });
}

/** Works the draft's figures out again from today's data, and writes new commentary to match. */
export async function refreshReportDraft(organisationId: string, id: string, revision: number, at = new Date()): Promise<ReportRunView> {
  const current = await getReportRun(organisationId, id);
  if (!current) throw new VersionError('That report no longer exists.', 404);
  if (current.run.status !== 'DRAFT' || current.run.revision !== revision) return changeDraft(organisationId, id, revision, {});
  const { data, commentary } = await freeze(organisationId, current.run.reportKey, current.report.period, await organisationClock(organisationId, at), at, true);
  return changeDraft(organisationId, id, revision, { data, commentary });
}

export async function deleteReportDraft(organisationId: string, id: string): Promise<ReportRunView> {
  const current = await getReportRun(organisationId, id);
  const { count } = await prisma.reportRun.deleteMany({ where: { id, organisationId, status: 'DRAFT' } });
  if (!current) throw new VersionError('That report no longer exists.', 404);
  if (count === 0) throw new VersionError('Only a draft can be deleted. Sent reports are kept.', 409);
  return current.run;
}

export async function approveReportRun(organisationId: string, id: string, revision: number, approver: string, now = new Date()): Promise<ReportRunView> {
  const current = await getReportRun(organisationId, id);
  if (!current) throw new VersionError('That report no longer exists.', 404);
  if (current.run.recipients.length === 0) throw new VersionError('Choose at least one recipient first.');
  return changeDraft(organisationId, id, revision, { status: 'APPROVED', approvedAt: now, approvedByLabel: approver, lastStatus: null });
}

/** Addresses an approved report has still to reach. */
export function undelivered(run: Pick<ReportRunView, 'recipients' | 'deliveredTo'>): ReportRecipient[] {
  return run.recipients.filter((r) => !run.deliveredTo.includes(r.email));
}

/** Takes a report whose sending failed, and reached nobody, back to a draft. */
export async function reopenReportRun(organisationId: string, id: string): Promise<ReportRunView> {
  const { count } = await prisma.reportRun.updateMany({
    where: { id, organisationId, status: 'APPROVED', lastStatus: { not: null }, deliveredTo: { isEmpty: true } },
    data: { status: 'DRAFT', approvedAt: null, approvedByLabel: null, lastStatus: null, revision: { increment: 1 } },
  });
  const current = await getReportRun(organisationId, id);
  if (!current) throw new VersionError('That report no longer exists.', 404);
  if (count === 0) throw new VersionError('This report is being sent or has already reached someone, so it can no longer be edited.', 409);
  return current.run;
}
