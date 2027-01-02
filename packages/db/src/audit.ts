import type { AuditActorType, Prisma, PrismaClient } from '@prisma/client';

/** How long audit entries are kept (F4.5). The worker deletes older ones daily. */
export const AUDIT_RETENTION_DAYS = 365;

export type AuditCategory = 'view' | 'export' | 'change' | 'delete' | 'share' | 'team' | 'agent';

/**
 * Every action the audit log records, with the words the log page shows and
 * the filter it falls under. Keys are stored as AuditEvent.action, so rename
 * a label freely but never a key.
 */
export const AUDIT_ACTIONS = {
  'dashboard.create': { label: 'Created a dashboard', category: 'change' },
  'dashboard.update': { label: 'Changed a dashboard', category: 'change' },
  'dashboard.rename': { label: 'Renamed a dashboard', category: 'change' },
  'dashboard.delete': { label: 'Deleted a dashboard', category: 'delete' },
  'dashboard.copy': { label: 'Copied a dashboard to another organisation', category: 'export' },
  'dashboard.copy_undo': { label: 'Removed a copied dashboard', category: 'delete' },
  'dashboard.export_pdf': { label: 'Exported a dashboard as PDF', category: 'export' },
  'report.export_pdf': { label: 'Exported a report as PDF', category: 'export' },
  'report.schedule': { label: 'Changed a report schedule', category: 'change' },
  'report.draft': { label: 'Prepared a report', category: 'change' },
  'report.edit': { label: 'Edited a report draft', category: 'change' },
  'report.delete': { label: 'Deleted a report draft', category: 'delete' },
  'report.approve': { label: 'Approved a report for sending', category: 'share' },
  'report.send': { label: 'Emailed a report', category: 'export' },
  'share.create': { label: 'Created a share link', category: 'share' },
  'share.update': { label: 'Changed a share link', category: 'share' },
  'share.view': { label: 'Shared dashboard opened', category: 'view' },
  'agent.apply': { label: 'Applied agent changes', category: 'agent' },
  'agent.auto_apply': { label: 'Agent applied changes on its own', category: 'agent' },
  'agent.reject': { label: 'Rejected agent changes', category: 'agent' },
  'agent.undo': { label: 'Undid a dashboard change', category: 'agent' },
  'agent.task_create': { label: 'Scheduled an agent task', category: 'agent' },
  'agent.task_update': { label: 'Changed an agent task', category: 'agent' },
  'agent.task_delete': { label: 'Deleted an agent task', category: 'agent' },
  'metric.update': { label: 'Changed an organisation metric', category: 'change' },
  'source.connect': { label: 'Connected a data source', category: 'change' },
  'source.update': { label: 'Changed a data source', category: 'change' },
  'source.key': { label: 'Made a new push API key', category: 'change' },
  'source.delete': { label: 'Removed a data source', category: 'delete' },
  'source.sync': { label: 'Started a sync', category: 'change' },
  'source.schedule': { label: 'Changed a sync schedule', category: 'change' },
  'source.mapping': { label: 'Changed a column mapping', category: 'change' },
  'source.export': { label: 'Downloaded a data source', category: 'export' },
  'import.upload': { label: 'Uploaded a file', category: 'change' },
  'import.confirm': { label: 'Imported a file', category: 'change' },
  'import.restart': { label: 'Started a failed import again', category: 'change' },
  'data.value_meaning': { label: 'Set what a value means', category: 'change' },
  'data.value_meaning_remove': { label: 'Removed what a value means', category: 'delete' },
  'data.employee_update': { label: 'Fixed an employee record', category: 'change' },
  'calculated_field.update': { label: 'Changed a calculated field', category: 'change' },
  'calculated_field.delete': { label: 'Removed a calculated field', category: 'delete' },
  'dataset_link.update': { label: 'Linked two datasets', category: 'change' },
  'dataset_link.delete': { label: 'Removed a link between datasets', category: 'delete' },
  'dataset.purpose': { label: 'Set what a dataset holds', category: 'change' },
  'dimension.update': { label: 'Changed shared dimensions', category: 'change' },
  'dimension.delete': { label: 'Removed a dimension link or alias', category: 'delete' },
  'team.invite': { label: 'Invited someone', category: 'team' },
  'team.invite_revoke': { label: 'Revoked an invite', category: 'team' },
  'team.invite_restore': { label: 'Restored an invite', category: 'team' },
  'team.invite_accept': { label: 'Joined from an invite', category: 'team' },
  'team.invite_resend': { label: 'Resent an invite', category: 'team' },
  'team.role_change': { label: 'Changed a role', category: 'team' },
  'team.remove': { label: 'Removed a member', category: 'team' },
  'team.restore': { label: 'Restored a member', category: 'team' },
  'team.field_access': { label: 'Changed who can see a field', category: 'team' },
  'team.owner_transfer_request': { label: 'Offered ownership', category: 'team' },
  'team.owner_transfer_cancel': { label: 'Withdrew an ownership offer', category: 'team' },
  'team.owner_transfer_accept': { label: 'Took over as Owner', category: 'team' },
  'team.owner_transfer_decline': { label: 'Declined ownership', category: 'team' },
  'org.autonomy': { label: 'Changed agent autonomy limits', category: 'change' },
  'org.digest': { label: 'Changed the weekly digest', category: 'change' },
  'org.alerts': { label: 'Changed how sensitive alerts are', category: 'change' },
  'org.branding': { label: 'Changed the report logo', category: 'change' },
  'org.create': { label: 'Created this organisation', category: 'team' },
  'org.profile': { label: 'Changed the organisation’s details', category: 'change' },
  'org.client_create': { label: 'Created a client organisation', category: 'team' },
  'support.grant': { label: 'Gave Koora Support access', category: 'team' },
  'support.revoke': { label: 'Ended Koora Support access', category: 'team' },
  'support.restore': { label: 'Restored Koora Support access', category: 'team' },
  'support.request': { label: 'Koora Support asked for access', category: 'team' },
  'support.view': { label: 'Koora Support viewed data', category: 'view' },
  'support.refused': { label: 'Koora Support was refused data', category: 'view' },
  'support.sync': { label: 'Koora Support started a sync', category: 'change' },
} as const satisfies Record<string, { label: string; category: AuditCategory }>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export interface AuditInput {
  organisationId: string;
  action: AuditAction;
  /** Defaults to USER when userId is given, SYSTEM otherwise. */
  actorType?: AuditActorType;
  userId?: string | null;
  /** Looked up from userId when left out. */
  actorLabel?: string | null;
  target?: { type: string; id?: string | null; label?: string | null };
  details?: Prisma.InputJsonObject;
  /**
   * Skip the entry when the same actor already did the same action to the same
   * target within this many minutes (autosaves, repeat views of a share link).
   */
  dedupeMinutes?: number;
}

/**
 * Adds an entry to an organisation's audit log (F4.5). It never throws: a
 * failure to record must not break the request or job being recorded, so it
 * is logged and dropped. Pass names and counts in details, never employee or
 * candidate records.
 */
export async function recordAudit(prisma: PrismaClient, input: AuditInput): Promise<void> {
  try {
    if (input.dedupeMinutes) {
      const recent = await prisma.auditEvent.findFirst({
        where: {
          organisationId: input.organisationId,
          action: input.action,
          actorUserId: input.userId ?? null,
          targetId: input.target?.id ?? null,
          createdAt: { gte: new Date(Date.now() - input.dedupeMinutes * 60 * 1000) },
        },
        select: { id: true },
      });
      if (recent) return;
    }
    let actorLabel = input.actorLabel ?? null;
    if (!actorLabel && input.userId) {
      const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { name: true, email: true } });
      actorLabel = user?.name || user?.email || null;
    }
    await prisma.auditEvent.create({
      data: {
        organisationId: input.organisationId,
        actorType: input.actorType ?? (input.userId ? 'USER' : 'SYSTEM'),
        actorUserId: input.userId ?? null,
        actorLabel,
        action: input.action,
        targetType: input.target?.type ?? null,
        targetId: input.target?.id ?? null,
        targetLabel: input.target?.label ?? null,
        details: input.details,
      },
    });
  } catch (err) {
    console.warn(
      `[audit] could not record ${input.action} for org=${input.organisationId}:`,
      err instanceof Error ? err.message : err,
    );
  }
}

/** Deletes audit entries older than AUDIT_RETENTION_DAYS; returns how many. */
export async function purgeOldAuditEvents(prisma: PrismaClient, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const { count } = await prisma.auditEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}

export const AUDIT_CATEGORIES: Record<AuditCategory, string> = {
  view: 'Views',
  export: 'Exports',
  change: 'Changes',
  delete: 'Deletions',
  share: 'Sharing',
  team: 'Team',
  agent: 'Agent',
};

export interface AuditEntry {
  id: string;
  at: string;
  actorType: AuditActorType;
  actor: string;
  action: string;
  label: string;
  category: AuditCategory | null;
  target: { type: string; id: string | null; label: string | null } | null;
  details: Prisma.JsonValue;
}

export interface AuditQuery {
  category?: AuditCategory;
  /** Only this actor's entries. */
  userId?: string;
  from?: Date;
  to?: Date;
  /** The id of the last entry of the previous page. */
  cursor?: string;
  limit?: number;
}

const ACTOR_FALLBACK: Record<AuditActorType, string> = {
  USER: 'A former member',
  AGENT: 'Koora agent',
  SYSTEM: 'Koora',
  PUBLIC: 'Someone with the link',
  SUPPORT: 'Koora Support',
};

/** One page of an organisation's audit log, newest first (F4.5). */
export async function listAuditEvents(
  prisma: PrismaClient,
  organisationId: string,
  query: AuditQuery = {},
): Promise<{ entries: AuditEntry[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
  const actions = query.category
    ? Object.entries(AUDIT_ACTIONS)
        .filter(([, a]) => a.category === query.category)
        .map(([key]) => key)
    : undefined;
  const rows = await prisma.auditEvent.findMany({
    where: {
      organisationId,
      ...(actions ? { action: { in: actions } } : {}),
      ...(query.userId ? { actorUserId: query.userId } : {}),
      ...(query.from || query.to ? { createdAt: { gte: query.from, lt: query.to } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    include: { actorUser: { select: { name: true, email: true } } },
  });
  const page = rows.slice(0, limit);
  return {
    entries: page.map((r) => {
      const known = (AUDIT_ACTIONS as Record<string, { label: string; category: AuditCategory }>)[r.action];
      const person = r.actorUser?.name || r.actorUser?.email || r.actorLabel;
      return {
        id: r.id,
        at: r.createdAt.toISOString(),
        actorType: r.actorType,
        actor:
          r.actorType === 'AGENT' && person ? `Koora agent for ${person}` : person || ACTOR_FALLBACK[r.actorType],
        action: r.action,
        label: known?.label ?? r.action,
        category: known?.category ?? null,
        target: r.targetType ? { type: r.targetType, id: r.targetId, label: r.targetLabel } : null,
        details: r.details,
      };
    }),
    nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
  };
}
