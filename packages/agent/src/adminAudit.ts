import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '@koora/db';

/**
 * The console's own audit trail (O8): every staff action, with who did it,
 * what, when, and why they entered an organisation. Organisations have their
 * own log (F4.5); this one is for Koora.
 */

export const ADMIN_ACTIONS = {
  'org.open': 'Opened an organisation',
  'note.add': 'Added an internal note',
  'note.delete': 'Deleted an internal note',
  'flag.set': 'Changed a feature flag',
  'invite.resend': 'Resent an invite',
  'user.search': 'Searched people',
  'user.sign_out': 'Signed someone out everywhere',
  'announcement.create': 'Scheduled an announcement',
  'announcement.end': 'Changed when an announcement ends',
  'access.request': 'Asked for support access',
  'access.view': 'Viewed data under a support grant',
  'access.refused': 'Was refused data without a grant',
  'access.sync': 'Started a sync under a support grant',
  'thread.reply': 'Replied to a help thread',
  'thread.note': 'Added an internal note to a help thread',
  'thread.status': 'Changed a help thread’s status',
  'thread.screenshot': 'Opened a help thread screenshot',
  'reply.save': 'Saved a reply',
  'reply.delete': 'Deleted a saved reply',
  'two_factor.set_up': 'Set up their authenticator app',
  'two_factor.sign_in': 'Signed in to the console',
  'two_factor.locked': 'Was locked out after wrong codes',
} as const;
export type AdminAction = keyof typeof ADMIN_ACTIONS;
export const adminActionKeys = Object.keys(ADMIN_ACTIONS) as [AdminAction, ...AdminAction[]];

/** Reasons offered when entering an organisation. */
export const ENTRY_REASONS = {
  support: 'Answering a support request',
  error: 'Looking into an error or a failed sync',
  setup: 'Helping with set-up',
  account: 'An account or plan question',
  other: 'Something else',
} as const;
export type EntryReason = keyof typeof ENTRY_REASONS;

export const entryReasonSchema = z
  .object({
    why: z.enum(Object.keys(ENTRY_REASONS) as [EntryReason, ...EntryReason[]]),
    detail: z.string().trim().max(300).optional(),
  })
  .refine((r) => r.why !== 'other' || (r.detail?.length ?? 0) >= 5, {
    message: 'Say in a few words why you are opening this organisation.',
    path: ['detail'],
  });

/** One line for the log: the reason, with the staff member's words after it. */
export function entryReasonText(input: z.infer<typeof entryReasonSchema>): string {
  const base = ENTRY_REASONS[input.why];
  return input.detail ? `${base}: ${input.detail}` : base;
}

export interface AdminActor {
  id: string;
  name: string | null;
  email: string;
}

export interface AdminActionInput {
  organisationId?: string | null;
  target?: { type: string; id: string; label?: string | null };
  reason?: string | null;
  details?: Prisma.InputJsonObject;
}

/**
 * Records a staff action. Unlike the organisation's log this one does not
 * swallow errors: a console action that cannot be recorded should fail.
 */
export async function recordAdminAction(actor: AdminActor, action: AdminAction, input: AdminActionInput = {}) {
  const organisation = input.organisationId
    ? await prisma.organisation.findUnique({ where: { id: input.organisationId }, select: { name: true } })
    : null;
  return prisma.adminAuditEvent.create({
    data: {
      actorId: actor.id,
      actorLabel: actor.name ?? actor.email,
      action,
      organisationId: input.organisationId ?? null,
      organisationName: organisation?.name ?? null,
      targetType: input.target?.type ?? null,
      targetId: input.target?.id ?? null,
      targetLabel: input.target?.label ?? null,
      reason: input.reason ?? null,
      details: input.details,
    },
  });
}

const REOPEN_MS = 30 * 60 * 1000;

/**
 * Records that a staff member opened an organisation, with their reason.
 * Reloading the page with the same reason within 30 minutes is one visit.
 */
export async function recordOrganisationOpen(actor: AdminActor, organisationId: string, reason: string, now = new Date()) {
  const recent = await prisma.adminAuditEvent.findFirst({
    where: {
      actorId: actor.id,
      action: 'org.open',
      organisationId,
      reason,
      createdAt: { gte: new Date(now.getTime() - REOPEN_MS) },
    },
    select: { id: true },
  });
  if (recent) return { recorded: false };
  await recordAdminAction(actor, 'org.open', { organisationId, reason });
  return { recorded: true };
}

export const adminLogFilterSchema = z
  .object({
    organisationId: z.string().min(1).max(64).optional(),
    actorId: z.string().min(1).max(64).optional(),
    action: z.enum(adminActionKeys).optional(),
  })
  .strict();

export interface AdminLogEntry {
  id: string;
  actor: string;
  action: AdminAction | string;
  label: string;
  organisationId: string | null;
  organisationName: string | null;
  target: string | null;
  reason: string | null;
  details: Prisma.JsonValue | null;
  createdAt: Date;
}

/** The newest console actions, at most 200, filtered by organisation, staff member or action. */
export async function listAdminLog(filter: z.infer<typeof adminLogFilterSchema> = {}, take = 200): Promise<AdminLogEntry[]> {
  const rows = await prisma.adminAuditEvent.findMany({
    where: { organisationId: filter.organisationId, actorId: filter.actorId, action: filter.action },
    orderBy: { createdAt: 'desc' },
    take,
  });
  return rows.map((r) => ({
    id: r.id,
    actor: r.actorLabel,
    action: r.action,
    label: ADMIN_ACTIONS[r.action as AdminAction] ?? r.action,
    organisationId: r.organisationId,
    organisationName: r.organisationName,
    target: r.targetLabel ?? r.targetId,
    reason: r.reason,
    details: r.details,
    createdAt: r.createdAt,
  }));
}

/** Staff who have acted in the console, for the log's filter. */
export async function adminLogActors(): Promise<{ id: string; label: string }[]> {
  const rows = await prisma.adminAuditEvent.findMany({
    where: { actorId: { not: null } },
    distinct: ['actorId'],
    select: { actorId: true, actorLabel: true },
    orderBy: { actorId: 'asc' },
  });
  return rows.map((r) => ({ id: r.actorId!, label: r.actorLabel }));
}
