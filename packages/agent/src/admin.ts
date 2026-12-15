// ── Admin console (O5) ───────────────────────────────────────────────────────
//
// What Koora staff see across organisations: metadata and counts only. No
// employee, candidate or dashboard contents leave an organisation through
// these functions; reaching those needs a support grant (O6).

import { prisma } from '@koora/db';
import type { ActivationStep, AnnouncementTone, Prisma, Role, SizeBand } from '@prisma/client';
import { z } from 'zod';
import { INDUSTRIES } from './organisationOptions';

export class AdminError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Activation stages in order; an organisation's stage is the furthest it got. */
export const ACTIVATION_STAGES: { step: ActivationStep; label: string }[] = [
  { step: 'SIGNED_UP', label: 'Signed up' },
  { step: 'SOURCE_CONNECTED', label: 'Connected a source' },
  { step: 'IMPORT_COMPLETED', label: 'Completed an import' },
  { step: 'DASHBOARD_VIEWED', label: 'Viewed a dashboard with data' },
];

/** Features staff can switch per organisation. No row means the default. */
export const FEATURE_FLAGS = {
  agent: { label: 'Dashboard agent', description: 'Ask the agent to build and change dashboards.', default: true },
  share_links: { label: 'Share links', description: 'Create read-only links to dashboards.', default: true },
} as const;
export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;
export const featureFlagKeys = Object.keys(FEATURE_FLAGS) as [FeatureFlagKey, ...FeatureFlagKey[]];

const DAY = 24 * 60 * 60 * 1000;

// ── Organisations ──

export const organisationFilterSchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    sizeBand: z.enum(['S1_50', 'S51_250', 'S251_1000', 'S1000_PLUS']).optional(),
    industry: z.enum(INDUSTRIES).optional(),
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    signedUpFrom: z.coerce.date().optional(),
    signedUpTo: z.coerce.date().optional(),
    stage: z.enum(['SIGNED_UP', 'SOURCE_CONNECTED', 'IMPORT_COMPLETED', 'DASHBOARD_VIEWED']).optional(),
    /** week / month: active within it; dormant: nothing for 30 days. */
    active: z.enum(['week', 'month', 'dormant']).optional(),
  })
  .strict();
export type OrganisationFilter = z.infer<typeof organisationFilterSchema>;

export interface OrganisationRow {
  id: string;
  name: string;
  industry: string | null;
  sizeBand: SizeBand | null;
  countries: string[];
  createdAt: Date;
  stage: ActivationStep | null;
  lastActiveAt: Date | null;
  members: number;
  sources: number;
  failingSources: number;
}

export function stageOf(reached: Iterable<ActivationStep>): ActivationStep | null {
  const set = new Set(reached);
  let stage: ActivationStep | null = null;
  for (const { step } of ACTIVATION_STAGES) if (set.has(step)) stage = step;
  return stage;
}

function matchesActive(lastActiveAt: Date | null, active: OrganisationFilter['active'], now: Date): boolean {
  if (!active) return true;
  const age = lastActiveAt ? now.getTime() - lastActiveAt.getTime() : Infinity;
  if (active === 'week') return age <= 7 * DAY;
  if (active === 'month') return age <= 30 * DAY;
  return age > 30 * DAY;
}

/** When each organisation last did anything that reached its audit log. */
async function lastActivity(organisationIds: string[]): Promise<Map<string, Date>> {
  if (organisationIds.length === 0) return new Map();
  const rows = await prisma.auditEvent.groupBy({
    by: ['organisationId'],
    where: { organisationId: { in: organisationIds }, actorType: 'USER' },
    _max: { createdAt: true },
  });
  return new Map(rows.flatMap((r) => (r._max.createdAt ? [[r.organisationId, r._max.createdAt] as const] : [])));
}

/** Every organisation matching the filters, newest first, at most 500. */
export async function listOrganisations(filter: OrganisationFilter, now = new Date()): Promise<OrganisationRow[]> {
  const where: Prisma.OrganisationWhereInput = {
    ...(filter.q && {
      OR: [
        { name: { contains: filter.q, mode: 'insensitive' } },
        { legalName: { contains: filter.q, mode: 'insensitive' } },
        { website: { contains: filter.q, mode: 'insensitive' } },
        { id: filter.q },
      ],
    }),
    ...(filter.sizeBand && { sizeBand: filter.sizeBand }),
    ...(filter.industry && { industry: filter.industry }),
    ...(filter.country && { countries: { has: filter.country } }),
    ...((filter.signedUpFrom || filter.signedUpTo) && {
      createdAt: { ...(filter.signedUpFrom && { gte: filter.signedUpFrom }), ...(filter.signedUpTo && { lte: filter.signedUpTo }) },
    }),
  };
  const orgs = await prisma.organisation.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: {
      id: true,
      name: true,
      industry: true,
      sizeBand: true,
      countries: true,
      createdAt: true,
      activationEvents: { select: { step: true } },
      dataSources: { select: { status: true, syncFailureCount: true } },
      _count: { select: { memberships: true } },
    },
  });
  const activity = await lastActivity(orgs.map((o) => o.id));
  return orgs
    .map((o) => ({
      id: o.id,
      name: o.name,
      industry: o.industry,
      sizeBand: o.sizeBand,
      countries: o.countries,
      createdAt: o.createdAt,
      stage: stageOf(o.activationEvents.map((e) => e.step)),
      lastActiveAt: activity.get(o.id) ?? null,
      members: o._count.memberships,
      sources: o.dataSources.length,
      failingSources: o.dataSources.filter((s) => s.status === 'ERROR' || s.syncFailureCount > 0).length,
    }))
    .filter((o) => (filter.stage ? o.stage === filter.stage : true))
    .filter((o) => matchesActive(o.lastActiveAt, filter.active, now));
}

export interface FlagState {
  key: FeatureFlagKey;
  label: string;
  description: string;
  enabled: boolean;
  /** False when a staff member has set it for this organisation. */
  isDefault: boolean;
}

/** Each known flag for an organisation: its own setting, or the default. */
export async function flagsFor(organisationId: string): Promise<FlagState[]> {
  const rows = await prisma.featureFlag.findMany({ where: { organisationId } });
  return featureFlagKeys.map((key) => {
    const row = rows.find((r) => r.key === key);
    const info = FEATURE_FLAGS[key];
    return { key, label: info.label, description: info.description, enabled: row?.enabled ?? info.default, isDefault: !row };
  });
}

/** Whether a feature is on for an organisation. */
export async function isFeatureEnabled(organisationId: string, key: FeatureFlagKey): Promise<boolean> {
  const row = await prisma.featureFlag.findUnique({
    where: { organisationId_key: { organisationId, key } },
    select: { enabled: true },
  });
  return row?.enabled ?? FEATURE_FLAGS[key].default;
}

export const featureFlagSchema = z.object({ key: z.enum(featureFlagKeys), enabled: z.boolean() }).strict();

/** Sets a flag for one organisation. Returns the previous value, for undo. */
export async function setFeatureFlag(
  staffId: string,
  organisationId: string,
  input: z.infer<typeof featureFlagSchema>,
): Promise<{ previous: boolean; enabled: boolean }> {
  await assertOrganisation(organisationId);
  const previous = await isFeatureEnabled(organisationId, input.key);
  await prisma.featureFlag.upsert({
    where: { organisationId_key: { organisationId, key: input.key } },
    create: { organisationId, key: input.key, enabled: input.enabled, updatedById: staffId },
    update: { enabled: input.enabled, updatedById: staffId },
  });
  return { previous, enabled: input.enabled };
}

async function assertOrganisation(organisationId: string): Promise<{ id: string; name: string }> {
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { id: true, name: true } });
  if (!org) throw new AdminError('Organisation not found.', 404);
  return org;
}

export interface OrganisationDetail {
  id: string;
  name: string;
  legalName: string | null;
  website: string | null;
  logoUrl: string | null;
  industry: string | null;
  sizeBand: SizeBand | null;
  countries: string[];
  locations: string[];
  timezone: string;
  currency: string;
  systemsUsed: Record<string, string | null> | null;
  goals: string[];
  createdAt: Date;
  onboardingCompletedAt: Date | null;
  managedBy: string | null;
  clients: string[];
  /** Plans are not in Koora yet: every organisation is on the pilot. */
  plan: 'Pilot';
  contacts: { kind: 'PRIMARY' | 'BILLING'; name: string; email: string; phone: string | null }[];
  members: { id: string; name: string | null; email: string; role: Role; joinedAt: Date }[];
  invites: { id: string; email: string; role: Role; expiresAt: Date; expired: boolean }[];
  sources: {
    id: string;
    name: string;
    kind: string;
    status: string;
    syncFrequency: string;
    lastSyncedAt: Date | null;
    lastSyncError: string | null;
    syncFailureCount: number;
  }[];
  /** Failed or partly failed imports: counts only, never the rows. */
  importErrors: { id: string; source: string; status: string; rowsTotal: number | null; rowsFailed: number | null; createdAt: Date }[];
  counts: { employees: number; pipelineRoles: number; applications: number; dashboards: number; metrics: number };
  ai: { proposals30d: number; applied30d: number; scheduledTasks: number };
  activation: Partial<Record<ActivationStep, Date>>;
  lastActiveAt: Date | null;
  flags: FlagState[];
  notes: { id: string; body: string; author: string | null; createdAt: Date }[];
}

/** Everything the console shows about one organisation, without a grant. */
export async function getOrganisationDetail(organisationId: string, now = new Date()): Promise<OrganisationDetail | null> {
  const org = await prisma.organisation.findUnique({
    where: { id: organisationId },
    include: {
      managedBy: { select: { name: true } },
      clients: { select: { name: true }, orderBy: { name: 'asc' } },
      contacts: { orderBy: { kind: 'asc' } },
      memberships: { orderBy: { createdAt: 'asc' }, include: { user: { select: { id: true, name: true, email: true } } } },
      invites: { where: { acceptedAt: null, revokedAt: null }, orderBy: { createdAt: 'desc' } },
      dataSources: { orderBy: { createdAt: 'asc' } },
      activationEvents: true,
      adminNotes: { orderBy: { createdAt: 'desc' }, take: 50, include: { author: { select: { name: true, email: true } } } },
    },
  });
  if (!org) return null;
  const since = new Date(now.getTime() - 30 * DAY);
  const [importErrors, employees, pipelineRoles, applications, dashboards, metrics, proposals30d, applied30d, scheduledTasks, activity, flags] =
    await Promise.all([
      prisma.importRun.findMany({
        where: { dataSource: { organisationId }, OR: [{ status: 'FAILED' }, { rowsFailed: { gt: 0 } }] },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, status: true, rowsTotal: true, rowsFailed: true, createdAt: true, dataSource: { select: { name: true } } },
      }),
      prisma.employee.count({ where: { organisationId } }),
      prisma.pipelineRole.count({ where: { organisationId } }),
      prisma.application.count({ where: { pipelineRole: { organisationId } } }),
      prisma.dashboardLayout.count({ where: { organisationId } }),
      prisma.orgMetric.count({ where: { organisationId, archivedAt: null } }),
      prisma.dashboardVersion.count({ where: { organisationId, authorType: 'AGENT', createdAt: { gte: since } } }),
      prisma.dashboardVersion.count({ where: { organisationId, authorType: 'AGENT', appliedAt: { gte: since } } }),
      prisma.agentTask.count({ where: { organisationId, enabled: true } }),
      lastActivity([organisationId]),
      flagsFor(organisationId),
    ]);

  const activation: Partial<Record<ActivationStep, Date>> = {};
  for (const e of org.activationEvents) {
    const prev = activation[e.step];
    if (!prev || e.occurredAt < prev) activation[e.step] = e.occurredAt;
  }

  return {
    id: org.id,
    name: org.name,
    legalName: org.legalName,
    website: org.website,
    logoUrl: org.brandLogoUrl,
    industry: org.industry,
    sizeBand: org.sizeBand,
    countries: org.countries,
    locations: org.locations,
    timezone: org.timezone,
    currency: org.currency,
    systemsUsed: (org.systemsUsed as Record<string, string | null> | null) ?? null,
    goals: org.goals,
    createdAt: org.createdAt,
    onboardingCompletedAt: org.onboardingCompletedAt,
    managedBy: org.managedBy?.name ?? null,
    clients: org.clients.map((c) => c.name),
    plan: 'Pilot',
    contacts: org.contacts.map((c) => ({ kind: c.kind, name: c.name, email: c.email, phone: c.phone })),
    members: org.memberships.map((m) => ({ ...m.user, role: m.role, joinedAt: m.createdAt })),
    invites: org.invites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt, expired: i.expiresAt < now })),
    sources: org.dataSources.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.kind,
      status: s.status,
      syncFrequency: s.syncFrequency,
      lastSyncedAt: s.lastSyncedAt,
      lastSyncError: s.lastSyncError,
      syncFailureCount: s.syncFailureCount,
    })),
    importErrors: importErrors.map((r) => ({
      id: r.id,
      source: r.dataSource.name,
      status: r.status,
      rowsTotal: r.rowsTotal,
      rowsFailed: r.rowsFailed,
      createdAt: r.createdAt,
    })),
    counts: { employees, pipelineRoles, applications, dashboards, metrics },
    ai: { proposals30d, applied30d, scheduledTasks },
    activation,
    lastActiveAt: activity.get(organisationId) ?? null,
    flags,
    notes: org.adminNotes.map((n) => ({ id: n.id, body: n.body, author: n.author?.name ?? n.author?.email ?? null, createdAt: n.createdAt })),
  };
}

export const adminNoteSchema = z.object({ body: z.string().trim().min(1, 'Write a note.').max(4000) }).strict();

export async function addAdminNote(staffId: string, organisationId: string, input: z.infer<typeof adminNoteSchema>) {
  await assertOrganisation(organisationId);
  return prisma.adminNote.create({ data: { organisationId, authorId: staffId, body: input.body } });
}

/** Deletes a note; returns it so it can be put back. */
export async function deleteAdminNote(organisationId: string, noteId: string) {
  const note = await prisma.adminNote.findUnique({ where: { id: noteId } });
  if (!note || note.organisationId !== organisationId) throw new AdminError('Note not found.', 404);
  await prisma.adminNote.delete({ where: { id: noteId } });
  return note;
}

// ── Users ──

export interface AdminUserRow {
  id: string;
  name: string | null;
  email: string;
  clerkId: string;
  platformRole: string;
  createdAt: Date;
  organisations: { id: string; name: string; role: Role; active: boolean }[];
  invites: { id: string; organisationId: string; organisation: string; role: Role; expiresAt: Date; expired: boolean }[];
}

/** People and waiting invites whose email contains the search, at most 50 of each. */
export async function findUsers(query: string, now = new Date()): Promise<AdminUserRow[]> {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const [users, invites] = await Promise.all([
    prisma.user.findMany({
      where: { email: { contains: q, mode: 'insensitive' } },
      take: 50,
      orderBy: { email: 'asc' },
      include: { memberships: { include: { organisation: { select: { id: true, name: true } } } } },
    }),
    prisma.invite.findMany({
      where: { email: { contains: q }, acceptedAt: null, revokedAt: null },
      take: 50,
      orderBy: { createdAt: 'desc' },
      include: { organisation: { select: { name: true } } },
    }),
  ]);
  const rows: AdminUserRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    clerkId: u.clerkId,
    platformRole: u.platformRole,
    createdAt: u.createdAt,
    organisations: u.memberships.map((m) => ({
      id: m.organisation.id,
      name: m.organisation.name,
      role: m.role,
      active: u.organisationId === m.organisationId,
    })),
    invites: [],
  }));
  for (const i of invites) {
    const invite = {
      id: i.id,
      organisationId: i.organisationId,
      organisation: i.organisation.name,
      role: i.role,
      expiresAt: i.expiresAt,
      expired: i.expiresAt < now,
    };
    const user = rows.find((r) => r.email.toLowerCase() === i.email);
    if (user) user.invites.push(invite);
    else
      rows.push({ id: `invite:${i.id}`, name: null, email: i.email, clerkId: '', platformRole: 'NONE', createdAt: i.createdAt, organisations: [], invites: [invite] });
  }
  return rows;
}

/**
 * Gives a waiting invite a fresh seven days for the console's resend. It
 * stays from whoever sent it: the organisation's own person, not staff.
 */
export async function extendInvite(inviteId: string, days: number, now = new Date()) {
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite) throw new AdminError('Invite not found.', 404);
  if (invite.acceptedAt) throw new AdminError('This invite has already been accepted.', 409);
  if (invite.revokedAt) throw new AdminError('The organisation revoked this invite.', 409);
  return prisma.invite.update({
    where: { id: inviteId },
    data: { expiresAt: new Date(now.getTime() + days * DAY) },
    include: { organisation: { select: { name: true } }, invitedBy: { select: { name: true, email: true } } },
  });
}

// ── Activation ──

export interface StuckOrganisation {
  id: string;
  name: string;
  createdAt: Date;
  /** When it reached its current stage. */
  since: Date;
}

/** Organisations whose furthest stage is each step, longest-waiting first. */
export async function stuckByStage(): Promise<Record<ActivationStep, StuckOrganisation[]>> {
  const orgs = await prisma.organisation.findMany({
    select: { id: true, name: true, createdAt: true, activationEvents: { select: { step: true, occurredAt: true } } },
  });
  const out = Object.fromEntries(ACTIVATION_STAGES.map((s) => [s.step, [] as StuckOrganisation[]])) as Record<
    ActivationStep,
    StuckOrganisation[]
  >;
  for (const o of orgs) {
    const stage = stageOf(o.activationEvents.map((e) => e.step));
    if (!stage || stage === 'DASHBOARD_VIEWED') continue;
    const since = o.activationEvents
      .filter((e) => e.step === stage)
      .reduce((min, e) => (e.occurredAt < min ? e.occurredAt : min), new Date(8.64e15));
    out[stage].push({ id: o.id, name: o.name, createdAt: o.createdAt, since });
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.since.getTime() - b.since.getTime());
  return out;
}

// ── System health ──

export interface SyncHealthRow {
  kind: string;
  sources: number;
  failing: number;
  failureRate: number;
}

export interface SystemHealth {
  syncByConnector: SyncHealthRow[];
  imports7d: { total: number; failed: number };
  agent7d: { proposals: number; applied: number };
  databaseBytes: number | null;
  organisations: number;
  users: number;
}

/** Sync failure rate by connector, recent imports and agent use, and the database's size. */
export async function systemHealth(now = new Date()): Promise<SystemHealth> {
  const week = new Date(now.getTime() - 7 * DAY);
  const [sources, importsTotal, importsFailed, proposals, applied, organisations, users, size] = await Promise.all([
    prisma.dataSource.findMany({ select: { kind: true, status: true, syncFailureCount: true } }),
    prisma.importRun.count({ where: { createdAt: { gte: week } } }),
    prisma.importRun.count({ where: { createdAt: { gte: week }, status: 'FAILED' } }),
    prisma.dashboardVersion.count({ where: { authorType: 'AGENT', createdAt: { gte: week } } }),
    prisma.dashboardVersion.count({ where: { authorType: 'AGENT', appliedAt: { gte: week } } }),
    prisma.organisation.count(),
    prisma.user.count(),
    // A fixed query with nothing from the request in it.
    prisma.$queryRaw<{ bytes: bigint }[]>`SELECT pg_database_size(current_database()) AS bytes`.catch(() => null),
  ]);
  const byKind = new Map<string, SyncHealthRow>();
  for (const s of sources) {
    const row = byKind.get(s.kind) ?? { kind: s.kind, sources: 0, failing: 0, failureRate: 0 };
    row.sources += 1;
    if (s.status === 'ERROR' || s.syncFailureCount > 0) row.failing += 1;
    byKind.set(s.kind, row);
  }
  const syncByConnector = [...byKind.values()]
    .map((r) => ({ ...r, failureRate: r.sources ? r.failing / r.sources : 0 }))
    .sort((a, b) => b.failureRate - a.failureRate || a.kind.localeCompare(b.kind));
  return {
    syncByConnector,
    imports7d: { total: importsTotal, failed: importsFailed },
    agent7d: { proposals, applied },
    databaseBytes: size?.[0] ? Number(size[0].bytes) : null,
    organisations,
    users,
  };
}

// ── Announcements ──

export const announcementSchema = z
  .object({
    organisationId: z.string().min(1).max(64).nullable(),
    message: z.string().trim().min(1, 'Write the message.').max(280),
    tone: z.enum(['INFO', 'WARNING']).default('INFO'),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
  })
  .strict()
  .refine((a) => a.endsAt > a.startsAt, { message: 'The end has to be after the start.', path: ['endsAt'] });

export async function createAnnouncement(staffId: string, input: z.infer<typeof announcementSchema>) {
  if (input.organisationId) await assertOrganisation(input.organisationId);
  return prisma.announcement.create({ data: { ...input, createdById: staffId } });
}

/** Ends an announcement now, or puts back the end it had (undo). */
export async function setAnnouncementEnd(id: string, endsAt: Date) {
  const existing = await prisma.announcement.findUnique({ where: { id } });
  if (!existing) throw new AdminError('Announcement not found.', 404);
  const updated = await prisma.announcement.update({ where: { id }, data: { endsAt } });
  return { previous: existing.endsAt, announcement: updated };
}

export async function listAnnouncements(now = new Date()) {
  const rows = await prisma.announcement.findMany({
    where: { endsAt: { gte: new Date(now.getTime() - 30 * DAY) } },
    orderBy: { startsAt: 'desc' },
    include: { organisation: { select: { name: true } }, createdBy: { select: { name: true, email: true } } },
  });
  return rows.map((a) => ({
    id: a.id,
    organisationId: a.organisationId,
    organisation: a.organisation?.name ?? null,
    message: a.message,
    tone: a.tone,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    createdBy: a.createdBy?.name ?? a.createdBy?.email ?? null,
    state: a.endsAt <= now ? ('ended' as const) : a.startsAt > now ? ('scheduled' as const) : ('live' as const),
  }));
}

/** Banners an organisation sees right now: its own and everyone's. */
export async function activeAnnouncements(
  organisationId: string,
  now = new Date(),
): Promise<{ id: string; message: string; tone: AnnouncementTone }[]> {
  return prisma.announcement.findMany({
    where: { startsAt: { lte: now }, endsAt: { gt: now }, OR: [{ organisationId: null }, { organisationId }] },
    orderBy: { startsAt: 'desc' },
    take: 3,
    select: { id: true, message: true, tone: true },
  });
}
