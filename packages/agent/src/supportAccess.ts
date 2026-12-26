import { z } from 'zod';
import type { SupportScope } from '@prisma/client';
import { prisma, recordAudit } from '@koora/db';
import { AdminError } from './admin';
import { recordAdminAction, type AdminActor } from './adminAudit';
import { TeamError, canManage, type TeamActor } from './team';

/**
 * Support access (O6). An Owner or Admin lets Koora Support into the
 * organisation for a set time; without that, the console sees metadata and
 * counts only. Every look at the data, and every refusal, is logged in both
 * the console log and the organisation's own audit log.
 */

const DAY = 24 * 60 * 60 * 1000;

export const SUPPORT_DURATIONS = { '24h': 1, '7d': 7, '30d': 30 } as const;
export type SupportDuration = keyof typeof SUPPORT_DURATIONS;

export const SUPPORT_SCOPES: Record<SupportScope, { label: string; description: string }> = {
  VIEW: { label: 'View only', description: 'See employees, dashboards and imported files.' },
  SETUP: { label: 'Set up', description: 'View, and also help with sources, mappings and dashboards.' },
};

export const supportGrantSchema = z
  .object({
    scope: z.enum(['VIEW', 'SETUP']),
    duration: z.enum(Object.keys(SUPPORT_DURATIONS) as [SupportDuration, ...SupportDuration[]]),
    note: z.string().trim().max(500).optional(),
    includeRestricted: z.boolean().default(false),
  })
  .strict();

export const supportRequestSchema = z
  .object({
    scope: z.enum(['VIEW', 'SETUP']),
    reason: z.string().trim().min(5, 'Say why Support needs access.').max(500),
  })
  .strict();

export interface SupportGrantView {
  id: string;
  scope: SupportScope;
  includeRestricted: boolean;
  note: string | null;
  grantedBy: string | null;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedBy: string | null;
  state: 'active' | 'expired' | 'revoked';
}

const grantInclude = {
  grantedBy: { select: { name: true, email: true } },
  revokedBy: { select: { name: true, email: true } },
} as const;

type GrantRow = Awaited<ReturnType<typeof prisma.supportAccessGrant.findFirstOrThrow<{ include: typeof grantInclude }>>>;

function view(g: GrantRow, now: Date): SupportGrantView {
  return {
    id: g.id,
    scope: g.scope,
    includeRestricted: g.includeRestricted,
    note: g.note,
    grantedBy: g.grantedBy?.name ?? g.grantedBy?.email ?? null,
    createdAt: g.createdAt,
    expiresAt: g.expiresAt,
    revokedAt: g.revokedAt,
    revokedBy: g.revokedBy?.name ?? g.revokedBy?.email ?? null,
    state: g.revokedAt ? 'revoked' : g.expiresAt <= now ? 'expired' : 'active',
  };
}

/** The grant in force now, if any. */
export async function activeSupportGrant(organisationId: string, now = new Date()): Promise<SupportGrantView | null> {
  const g = await prisma.supportAccessGrant.findFirst({
    where: { organisationId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
    include: grantInclude,
  });
  return g ? view(g, now) : null;
}

export interface SupportAccessState {
  active: SupportGrantView | null;
  history: SupportGrantView[];
  requests: { id: string; scope: SupportScope; reason: string; requestedBy: string | null; createdAt: Date }[];
}

/** What Settings → Security shows: the live grant, past ones and open requests. */
export async function supportAccessState(organisationId: string, now = new Date()): Promise<SupportAccessState> {
  const [grants, requests] = await Promise.all([
    prisma.supportAccessGrant.findMany({
      where: { organisationId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: grantInclude,
    }),
    prisma.supportAccessRequest.findMany({
      where: { organisationId, resolvedAt: null, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } },
      orderBy: { createdAt: 'desc' },
      include: { requestedBy: { select: { name: true, email: true } } },
    }),
  ]);
  const views = grants.map((g) => view(g, now));
  return {
    active: views.find((g) => g.state === 'active') ?? null,
    history: views,
    requests: requests.map((r) => ({
      id: r.id,
      scope: r.scope,
      reason: r.reason,
      // The organisation sees "Koora Support", not the staff member's address.
      requestedBy: r.requestedBy?.name ?? 'Koora Support',
      createdAt: r.createdAt,
    })),
  };
}

function assertManager(actor: TeamActor): void {
  if (!canManage(actor.role)) throw new TeamError('Only Owners and Admins can manage support access.', 403);
}

/**
 * Lets Koora Support in. Replaces any live grant, and answers any open
 * requests. Only the Owner can include restricted fields.
 */
export async function grantSupportAccess(actor: TeamActor, input: z.infer<typeof supportGrantSchema>, now = new Date()) {
  assertManager(actor);
  if (input.includeRestricted && actor.role !== 'OWNER') {
    throw new TeamError('Only the Owner can let Support see restricted fields.', 403);
  }
  const expiresAt = new Date(now.getTime() + SUPPORT_DURATIONS[input.duration] * DAY);
  const [, , grant] = await prisma.$transaction([
    prisma.supportAccessGrant.updateMany({
      where: { organisationId: actor.organisationId, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now, revokedById: actor.id },
    }),
    prisma.supportAccessRequest.updateMany({
      where: { organisationId: actor.organisationId, resolvedAt: null },
      data: { resolvedAt: now },
    }),
    prisma.supportAccessGrant.create({
      data: {
        organisationId: actor.organisationId,
        scope: input.scope,
        includeRestricted: input.includeRestricted,
        note: input.note || null,
        grantedById: actor.id,
        expiresAt,
      },
      include: grantInclude,
    }),
  ]);
  return view(grant, now);
}

async function orgGrant(actor: TeamActor, grantId: string) {
  const grant = await prisma.supportAccessGrant.findUnique({ where: { id: grantId } });
  if (!grant || grant.organisationId !== actor.organisationId) throw new TeamError('Grant not found.', 404);
  return grant;
}

/** Ends a grant now. */
export async function revokeSupportAccess(actor: TeamActor, grantId: string, now = new Date()) {
  assertManager(actor);
  const grant = await orgGrant(actor, grantId);
  if (grant.revokedAt) throw new TeamError('This access has already ended.', 409);
  const updated = await prisma.supportAccessGrant.update({
    where: { id: grantId },
    data: { revokedAt: now, revokedById: actor.id },
    include: grantInclude,
  });
  return view(updated, now);
}

/** Undoes a revoke, while the grant's own end is still ahead and no other grant is live. */
export async function restoreSupportAccess(actor: TeamActor, grantId: string, now = new Date()) {
  assertManager(actor);
  const grant = await orgGrant(actor, grantId);
  if (!grant.revokedAt) throw new TeamError('This access has not been ended.', 409);
  if (grant.expiresAt <= now) throw new TeamError('This access has run out; give access again instead.', 409);
  if (await activeSupportGrant(actor.organisationId, now)) throw new TeamError('Support already has access.', 409);
  const updated = await prisma.supportAccessGrant.update({
    where: { id: grantId },
    data: { revokedAt: null, revokedById: null },
    include: grantInclude,
  });
  return view(updated, now);
}

/**
 * Asks an organisation for access from the console. Returns the Owner's and
 * Admins' addresses to email; approval happens in the app.
 */
export async function requestSupportAccess(staff: AdminActor, organisationId: string, input: z.infer<typeof supportRequestSchema>) {
  const org = await prisma.organisation.findUnique({
    where: { id: organisationId },
    select: { name: true, memberships: { where: { role: { in: ['OWNER', 'ADMIN'] } }, select: { user: { select: { email: true } } } } },
  });
  if (!org) throw new AdminError('Organisation not found.', 404);
  const request = await prisma.supportAccessRequest.create({
    data: { organisationId, requestedById: staff.id, scope: input.scope, reason: input.reason },
  });
  await recordAdminAction(staff, 'access.request', {
    organisationId,
    target: { type: 'request', id: request.id },
    reason: input.reason,
    details: { scope: input.scope },
  });
  await recordAudit(prisma, {
    organisationId,
    action: 'support.request',
    actorType: 'SUPPORT',
    actorLabel: `Koora Support (${staff.name ?? staff.email})`,
    target: { type: 'request', id: request.id },
    details: { scope: input.scope },
  });
  return { request, organisationName: org.name, recipients: org.memberships.map((m) => m.user.email).filter(Boolean) };
}

// ── The data, under a grant ──

export type SupportDataKind = 'employees' | 'dashboards' | 'files';
export const SUPPORT_DATA_KINDS: Record<SupportDataKind, string> = {
  employees: 'Employees',
  dashboards: 'Dashboards',
  files: 'Imported files',
};

export interface SupportEmployeeRow {
  id: string;
  fullName: string;
  email: string | null;
  department: string | null;
  jobTitle: string | null;
  level: string | null;
  status: string;
  startDate: Date | null;
  endDate: Date | null;
  location: string | null;
  attributes: Record<string, unknown>;
}

export type SupportData =
  | { kind: 'employees'; rows: SupportEmployeeRow[]; total: number; hiddenFields: string[] }
  | { kind: 'dashboards'; rows: { id: string; name: string; isDefault: boolean; widgets: string[]; updatedAt: Date }[] }
  | {
      kind: 'files';
      rows: { id: string; fileName: string; source: string; status: string; rowsTotal: number | null; rowsFailed: number | null; createdAt: Date }[];
    };

const ROW_LIMIT = 200;

async function employees(organisationId: string, includeRestricted: boolean): Promise<SupportData> {
  const [rows, total, defs] = await Promise.all([
    prisma.employee.findMany({
      where: { organisationId },
      orderBy: { fullName: 'asc' },
      take: ROW_LIMIT,
      // metadata is the source's raw record: never shown.
      select: {
        id: true,
        fullName: true,
        email: true,
        department: true,
        jobTitle: true,
        level: true,
        status: true,
        startDate: true,
        endDate: true,
        location: true,
        attributes: true,
      },
    }),
    prisma.employee.count({ where: { organisationId } }),
    prisma.fieldDefinition.findMany({ where: { organisationId, entity: 'employee' }, select: { key: true, label: true, restricted: true } }),
  ]);
  const hidden = includeRestricted ? [] : defs.filter((d) => d.restricted);
  const hiddenKeys = new Set(hidden.map((d) => d.key));
  return {
    kind: 'employees',
    total,
    hiddenFields: hidden.map((d) => d.label),
    rows: rows.map((e) => {
      const attrs = (e.attributes && typeof e.attributes === 'object' && !Array.isArray(e.attributes) ? e.attributes : {}) as Record<string, unknown>;
      return { ...e, attributes: Object.fromEntries(Object.entries(attrs).filter(([k]) => !hiddenKeys.has(k))) };
    }),
  };
}

async function dashboards(organisationId: string): Promise<SupportData> {
  const rows = await prisma.dashboardLayout.findMany({
    where: { organisationId },
    orderBy: { updatedAt: 'desc' },
    take: ROW_LIMIT,
    select: { id: true, name: true, isDefault: true, layoutConfig: true, updatedAt: true },
  });
  return {
    kind: 'dashboards',
    rows: rows.map((l) => {
      const widgets = ((l.layoutConfig as { widgets?: { title?: unknown; type?: unknown }[] } | null)?.widgets ?? []).map((w) =>
        typeof w.title === 'string' && w.title ? w.title : typeof w.type === 'string' ? w.type : 'Widget',
      );
      return { id: l.id, name: l.name, isDefault: l.isDefault, widgets, updatedAt: l.updatedAt };
    }),
  };
}

async function files(organisationId: string): Promise<SupportData> {
  const runs = await prisma.importRun.findMany({
    where: { dataSource: { organisationId } },
    orderBy: { createdAt: 'desc' },
    take: ROW_LIMIT,
    select: {
      id: true,
      status: true,
      rowsTotal: true,
      rowsFailed: true,
      metadata: true,
      createdAt: true,
      dataSource: { select: { name: true } },
    },
  });
  return {
    kind: 'files',
    rows: runs.map((r) => ({
      id: r.id,
      fileName: String((r.metadata as { fileName?: unknown } | null)?.fileName ?? '—'),
      source: r.dataSource.name,
      status: r.status,
      rowsTotal: r.rowsTotal,
      rowsFailed: r.rowsFailed,
      createdAt: r.createdAt,
    })),
  };
}

function staffLabel(staff: AdminActor): string {
  return `Koora Support (${staff.name ?? staff.email})`;
}

/**
 * The console's only way to an organisation's records. Without a live grant
 * it refuses (403) and logs the refusal in both logs; with one it logs the
 * look and returns the data, restricted fields hidden unless the Owner
 * allowed them.
 */
export async function openSupportData(staff: AdminActor, organisationId: string, kind: SupportDataKind, now = new Date()): Promise<SupportData> {
  const org = await prisma.organisation.findUnique({ where: { id: organisationId }, select: { id: true } });
  if (!org) throw new AdminError('Organisation not found.', 404);
  const grant = await activeSupportGrant(organisationId, now);
  const target = { type: 'data', id: kind, label: SUPPORT_DATA_KINDS[kind] };
  if (!grant) {
    await recordAdminAction(staff, 'access.refused', { organisationId, target });
    await recordAudit(prisma, { organisationId, action: 'support.refused', actorType: 'SUPPORT', actorLabel: staffLabel(staff), target });
    throw new AdminError('This organisation has not given Koora Support access. Ask for access first.', 403);
  }
  await recordAdminAction(staff, 'access.view', { organisationId, target, details: { grantId: grant.id } });
  await recordAudit(prisma, {
    organisationId,
    action: 'support.view',
    actorType: 'SUPPORT',
    actorLabel: staffLabel(staff),
    target,
    dedupeMinutes: 10,
  });
  if (kind === 'employees') return employees(organisationId, grant.includeRestricted);
  if (kind === 'dashboards') return dashboards(organisationId);
  return files(organisationId);
}

/**
 * For set-up help (SETUP scope): checks the grant and the source, and logs
 * the sync in both logs. The caller queues the job.
 */
export async function authoriseSupportSync(staff: AdminActor, organisationId: string, dataSourceId: string, now = new Date()) {
  const grant = await activeSupportGrant(organisationId, now);
  const source = await prisma.dataSource.findUnique({ where: { id: dataSourceId }, select: { organisationId: true, name: true, kind: true } });
  if (!source || source.organisationId !== organisationId) throw new AdminError('Source not found.', 404);
  const target = { type: 'source', id: dataSourceId, label: source.name };
  if (!grant || grant.scope !== 'SETUP') {
    await recordAdminAction(staff, 'access.refused', { organisationId, target, details: { needed: 'SETUP' } });
    await recordAudit(prisma, { organisationId, action: 'support.refused', actorType: 'SUPPORT', actorLabel: staffLabel(staff), target });
    throw new AdminError('Starting a sync needs set-up access from the organisation.', 403);
  }
  if (!['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API', 'PUSH_API'].includes(source.kind)) {
    throw new AdminError(`${source.kind} sources cannot be synced by hand.`, 400);
  }
  await recordAdminAction(staff, 'access.sync', { organisationId, target, details: { grantId: grant.id } });
  await recordAudit(prisma, { organisationId, action: 'support.sync', actorType: 'SUPPORT', actorLabel: staffLabel(staff), target });
  return source;
}
