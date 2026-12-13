// Team: members, roles, invites and restricted fields (F3.6). Every function
// takes the caller and refuses records from any other organisation.
//
// Roles: an Owner can do everything; an Admin can do everything except grant,
// change or remove the Owner role; a Member reads dashboards and builds their
// own views but changes no organisation data or settings. An organisation
// always keeps at least one Owner.
//
// An invite names an email address and a role. It is taken up the first time
// someone signs in with that verified address and no organisation yet, or,
// for someone already in Koora, from the organisation switcher (F4.2). Either
// way the address must be verified, so no link or token has to be kept secret.
//
// A person can belong to several organisations (F4.2). Membership rows say
// who belongs where; User.organisationId and User.role mirror the one they
// are working in (see memberships.ts in @koora/db).

import { addMembership, memberOfOrganisation, prisma, recordActivation, removeMembership } from '@koora/db';
import type { Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CORE_MODEL_LABELS, METRIC_FIELDS, customFieldKey, type CoreModel } from '@koora/analytics';

export const ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
export const ROLE_LABELS: Record<Role, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' };
export const INVITE_DAYS = 14;

export class TeamError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export interface TeamActor {
  id: string;
  organisationId: string;
  role: Role;
}

/** Owners and Admins manage the team, data sources and settings. */
export function canManage(role: Role | string | null | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
  role: z.enum(ROLES).default('MEMBER'),
});
export const memberUpdateSchema = z.object({ role: z.enum(ROLES) });
export const memberRestoreSchema = z.object({ userId: z.string().min(1).max(64), role: z.enum(ROLES) });
export const inviteUpdateSchema = z.object({ revoked: z.boolean() });
export const fieldAccessSchema = z.object({ restricted: z.boolean() });

export interface TeamMember {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  joinedAt: string;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: Role;
  invitedBy: string | null;
  expiresAt: string;
  revoked: boolean;
}

function assertManager(actor: TeamActor): void {
  if (!canManage(actor.role)) throw new TeamError('Only Owners and Admins can manage the team.', 403);
}

function assertMayGrant(actor: TeamActor, role: Role): void {
  if (role === 'OWNER' && actor.role !== 'OWNER') throw new TeamError('Only an Owner can make someone an Owner.', 403);
}

const ROLE_ORDER: Record<Role, number> = { OWNER: 0, ADMIN: 1, MEMBER: 2 };

function toInvite(i: {
  id: string;
  email: string;
  role: Role;
  expiresAt: Date;
  revokedAt: Date | null;
  invitedBy?: { name: string | null; email: string } | null;
}): PendingInvite {
  return {
    id: i.id,
    email: i.email,
    role: i.role,
    invitedBy: i.invitedBy ? (i.invitedBy.name ?? i.invitedBy.email) : null,
    expiresAt: i.expiresAt.toISOString(),
    revoked: i.revokedAt !== null,
  };
}

function inviteExpiry(now = new Date()): Date {
  return new Date(now.getTime() + INVITE_DAYS * 86_400_000);
}

/** Members and invites still waiting. Everyone in the organisation can see who is on it. */
export async function listTeam(organisationId: string, now = new Date()): Promise<{ members: TeamMember[]; invites: PendingInvite[] }> {
  const [users, invites] = await Promise.all([
    prisma.membership.findMany({
      where: { organisationId },
      select: { role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.invite.findMany({
      where: { organisationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
      include: { invitedBy: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const members = users
    .map((m) => ({ ...m.user, role: m.role, createdAt: m.createdAt }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || (a.name ?? a.email).localeCompare(b.name ?? b.email))
    .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, joinedAt: u.createdAt.toISOString() }));
  return { members, invites: invites.map(toInvite) };
}

/**
 * Invites an email address, or renews the waiting invite for it with the new
 * role. Refuses anyone already on this team. Someone in another organisation
 * can be invited too: they accept from the organisation switcher (F4.2).
 */
export async function inviteMember(
  actor: TeamActor,
  input: z.infer<typeof inviteSchema>,
  now = new Date(),
): Promise<{ invite: PendingInvite; created: boolean }> {
  assertManager(actor);
  assertMayGrant(actor, input.role);
  const email = input.email.trim().toLowerCase();

  const existing = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, ...memberOfOrganisation(actor.organisationId) },
    select: { id: true },
  });
  if (existing) throw new TeamError('This person is already on the team.', 409);

  const waiting = await prisma.invite.findFirst({
    where: { organisationId: actor.organisationId, email, acceptedAt: null, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  const include = { invitedBy: { select: { name: true, email: true } } } as const;
  if (waiting) {
    const renewed = await prisma.invite.update({
      where: { id: waiting.id },
      data: { role: input.role, expiresAt: inviteExpiry(now), invitedById: actor.id },
      include,
    });
    return { invite: toInvite(renewed), created: false };
  }
  const invite = await prisma.invite.create({
    data: { organisationId: actor.organisationId, email, role: input.role, invitedById: actor.id, expiresAt: inviteExpiry(now) },
    include,
  });
  return { invite: toInvite(invite), created: true };
}

/** Revokes a waiting invite, or brings a revoked one back (undo). */
export async function setInviteRevoked(actor: TeamActor, inviteId: string, revoked: boolean, now = new Date()): Promise<PendingInvite> {
  assertManager(actor);
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite || invite.organisationId !== actor.organisationId) throw new TeamError('Invite not found.', 404);
  if (invite.acceptedAt) throw new TeamError('This invite has already been accepted.', 409);
  assertMayGrant(actor, invite.role);
  const saved = await prisma.invite.update({
    where: { id: invite.id },
    data: revoked
      ? { revokedAt: invite.revokedAt ?? now }
      : { revokedAt: null, ...(invite.expiresAt <= now ? { expiresAt: inviteExpiry(now) } : {}) },
    include: { invitedBy: { select: { name: true, email: true } } },
  });
  return toInvite(saved);
}

async function memberOf(actor: TeamActor, memberId: string) {
  const membership = await prisma.membership.findUnique({
    where: { userId_organisationId: { userId: memberId, organisationId: actor.organisationId } },
    select: { role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
  });
  if (!membership) throw new TeamError('Member not found.', 404);
  return { ...membership.user, role: membership.role, createdAt: membership.createdAt };
}

async function assertAnotherOwner(organisationId: string, memberId: string): Promise<void> {
  const others = await prisma.membership.count({ where: { organisationId, role: 'OWNER', userId: { not: memberId } } });
  if (others === 0) throw new TeamError('An organisation needs at least one Owner. Make someone else an Owner first.');
}

function toMember(u: { id: string; name: string | null; email: string; role: Role; createdAt: Date }): TeamMember {
  return { id: u.id, name: u.name, email: u.email, role: u.role, joinedAt: u.createdAt.toISOString() };
}

/** Changes a member's role. Returns the role they had, for undo. */
export async function changeMemberRole(
  actor: TeamActor,
  memberId: string,
  role: Role,
): Promise<{ member: TeamMember; previousRole: Role }> {
  assertManager(actor);
  const member = await memberOf(actor, memberId);
  if (member.role === 'OWNER' && actor.role !== 'OWNER') throw new TeamError("Only an Owner can change an Owner's role.", 403);
  assertMayGrant(actor, role);
  if (member.role === 'OWNER' && role !== 'OWNER') await assertAnotherOwner(actor.organisationId, member.id);
  await addMembership(prisma, member.id, actor.organisationId, role);
  return { member: toMember({ ...member, role }), previousRole: member.role };
}

/**
 * Removes someone from the organisation. Their dashboards stay; their
 * scheduled tasks stop running while they are out. Undo with restoreMember.
 */
export async function removeMember(actor: TeamActor, memberId: string): Promise<{ member: TeamMember }> {
  assertManager(actor);
  const member = await memberOf(actor, memberId);
  if (member.role === 'OWNER' && actor.role !== 'OWNER') throw new TeamError('Only an Owner can remove an Owner.', 403);
  if (member.role === 'OWNER') await assertAnotherOwner(actor.organisationId, member.id);
  await prisma.$transaction(async (tx) => {
    await removeMembership(tx, member.id, actor.organisationId);
    await tx.user.update({ where: { id: member.id }, data: { removedFromOrganisationId: actor.organisationId } });
  });
  return { member: toMember(member) };
}

/** Undoes a removal. */
export async function restoreMember(actor: TeamActor, userId: string, role: Role): Promise<{ member: TeamMember }> {
  assertManager(actor);
  assertMayGrant(actor, role);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.removedFromOrganisationId !== actor.organisationId) throw new TeamError('Member not found.', 404);
  const saved = await prisma.$transaction(async (tx) => {
    await addMembership(tx, user.id, actor.organisationId, role);
    return tx.user.update({ where: { id: user.id }, data: { removedFromOrganisationId: null }, select: { id: true, name: true, email: true, createdAt: true } });
  });
  return { member: toMember({ ...saved, role }) };
}

/**
 * On first sign-in: joins the organisation of the newest waiting invite for
 * one of the person's verified addresses. Returns the organisation, or null
 * when there is no invite (or they already belong to one).
 */
export async function acceptInvite(userId: string, verifiedEmails: string[], now = new Date()): Promise<string | null> {
  const emails = [...new Set(verifiedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) return null;
  const invite = await prisma.invite.findFirst({
    where: { email: { in: emails }, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' },
  });
  if (!invite) return null;
  return prisma.$transaction(async (tx) => {
    // Both writes are conditional, so two requests at once cannot join twice.
    const joined = await tx.user.updateMany({
      where: { id: userId, organisationId: null },
      data: { organisationId: invite.organisationId, role: invite.role, removedFromOrganisationId: null },
    });
    if (joined.count > 0) {
      await tx.membership.upsert({
        where: { userId_organisationId: { userId, organisationId: invite.organisationId } },
        create: { userId, organisationId: invite.organisationId, role: invite.role },
        update: { role: invite.role },
      });
    }
    if (joined.count === 0) {
      // A request at the same moment already gave this user an organisation.
      const current = await tx.user.findUnique({ where: { id: userId }, select: { organisationId: true } });
      return current?.organisationId ?? null;
    }
    const taken = await tx.invite.updateMany({
      where: { id: invite.id, acceptedAt: null, revokedAt: null },
      data: { acceptedAt: now },
    });
    if (taken.count === 0) throw new TeamError('This invite is no longer valid.', 409);
    return invite.organisationId;
  });
}

// ── Workspaces (F4.2) ───────────────────────────────────────────────────────

export const createOrganisationSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the organisation a name.').max(80),
    /** Manage it from the organisation you are in now (agency and client). */
    managed: z.boolean().default(true),
  })
  .strict();
export const switchOrganisationSchema = z.object({ organisationId: z.string().min(1).max(64) }).strict();
export const brandingSchema = z
  .object({
    brandLogoUrl: z
      .string()
      .trim()
      .max(500)
      .url('Enter the full address of the logo, starting with https://')
      .refine((u) => u.startsWith('https://'), 'The logo address must start with https://')
      .nullable(),
  })
  .strict();

export interface InvitationView {
  id: string;
  organisationName: string;
  role: Role;
  expiresAt: string;
}

function normaliseEmails(emails: string[]): string[] {
  return [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

/** Waiting invites for the person's verified addresses, to organisations they are not in yet. */
export async function invitationsFor(userId: string, verifiedEmails: string[], now = new Date()): Promise<InvitationView[]> {
  const emails = normaliseEmails(verifiedEmails);
  if (!emails.length) return [];
  const invites = await prisma.invite.findMany({
    where: {
      email: { in: emails },
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: now },
      organisation: { memberships: { none: { userId } } },
    },
    include: { organisation: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const seen = new Set<string>();
  return invites
    .filter((i) => (seen.has(i.organisationId) ? false : (seen.add(i.organisationId), true)))
    .map((i) => ({ id: i.id, organisationName: i.organisation.name, role: i.role, expiresAt: i.expiresAt.toISOString() }));
}

/**
 * Accepts an invite sent to one of the person's verified addresses and makes
 * its organisation the active one. Returns the organisation.
 */
export async function acceptInvitation(userId: string, inviteId: string, verifiedEmails: string[], now = new Date()): Promise<string> {
  const emails = normaliseEmails(verifiedEmails);
  const invite = await prisma.invite.findUnique({ where: { id: inviteId } });
  if (!invite || !emails.includes(invite.email)) throw new TeamError('Invite not found.', 404);
  if (invite.acceptedAt || invite.revokedAt || invite.expiresAt <= now) throw new TeamError('This invite is no longer valid.', 409);
  return prisma.$transaction(async (tx) => {
    const taken = await tx.invite.updateMany({
      where: { id: invite.id, acceptedAt: null, revokedAt: null },
      data: { acceptedAt: now },
    });
    if (taken.count === 0) throw new TeamError('This invite is no longer valid.', 409);
    const existing = await tx.membership.findUnique({
      where: { userId_organisationId: { userId, organisationId: invite.organisationId } },
    });
    // Already a member: keep the role they have rather than change it silently.
    await addMembership(tx, userId, invite.organisationId, existing?.role ?? invite.role, { activate: true });
    await tx.user.updateMany({ where: { id: userId, removedFromOrganisationId: invite.organisationId }, data: { removedFromOrganisationId: null } });
    return invite.organisationId;
  });
}

/**
 * Starts a new organisation with the person as its Owner, and switches to
 * it. When `managed` is set and they are an Owner or Admin where they are
 * now, that organisation becomes its managing agency.
 */
export async function createOrganisation(
  actor: { id: string; organisationId: string | null; role: Role },
  input: z.infer<typeof createOrganisationSchema>,
): Promise<{ id: string; name: string; managedBy: string | null }> {
  const managedBy = input.managed && actor.organisationId && canManage(actor.role) ? actor.organisationId : null;
  const created = await prisma.$transaction(async (tx) => {
    const org = await tx.organisation.create({
      data: { name: input.name, slug: `org-${randomUUID()}`, managedByOrganisationId: managedBy },
      select: { id: true, name: true, createdAt: true, managedBy: { select: { name: true } } },
    });
    await addMembership(tx, actor.id, org.id, 'OWNER', { activate: true });
    return org;
  });
  await recordActivation(prisma, created.id, 'SIGNED_UP', created.createdAt);
  return { id: created.id, name: created.name, managedBy: created.managedBy?.name ?? null };
}

/** Sets or clears the logo the organisation puts on the reports it brands. */
export async function setBranding(actor: TeamActor, input: z.infer<typeof brandingSchema>): Promise<{ brandLogoUrl: string | null; previous: string | null }> {
  assertManager(actor);
  const before = await prisma.organisation.findUnique({ where: { id: actor.organisationId }, select: { brandLogoUrl: true } });
  if (!before) throw new TeamError('Organisation not found.', 404);
  await prisma.organisation.update({ where: { id: actor.organisationId }, data: { brandLogoUrl: input.brandLogoUrl } });
  return { brandLogoUrl: input.brandLogoUrl, previous: before.brandLogoUrl };
}

// ── Restricted fields ───────────────────────────────────────────────────────

export interface FieldAccessRow {
  /** FieldDefinition id; null for a built-in field. */
  id: string | null;
  key: string;
  label: string;
  dataset: string;
  restricted: boolean;
  /** Built-in restrictions cannot be lifted. */
  fixed: boolean;
}

/** Custom fields and dataset columns with whether each is restricted, and the built-in restricted fields. */
export async function listFieldAccess(organisationId: string): Promise<FieldAccessRow[]> {
  const [defs, datasets] = await Promise.all([
    prisma.fieldDefinition.findMany({
      where: { organisationId },
      select: { id: true, entity: true, key: true, label: true, restricted: true },
      orderBy: [{ entity: 'asc' }, { label: 'asc' }],
    }),
    prisma.dataset.findMany({ where: { organisationId }, select: { key: true, name: true } }),
  ]);
  const datasetNames = new Map(datasets.map((d) => [d.key, d.name]));
  const builtin: FieldAccessRow[] = Object.entries(METRIC_FIELDS)
    .filter(([, f]) => f.restricted)
    .map(([key, f]) => ({ id: null, key, label: f.label, dataset: CORE_MODEL_LABELS[f.model as CoreModel] ?? f.model, restricted: true, fixed: true }));
  const custom: FieldAccessRow[] = defs.map((d) => ({
    id: d.id,
    key: customFieldKey(d.entity, d.key),
    label: d.label,
    dataset: datasetNames.get(d.entity) ?? CORE_MODEL_LABELS[d.entity as CoreModel] ?? d.entity,
    restricted: d.restricted,
    fixed: false,
  }));
  return [...builtin, ...custom];
}

/** Marks a custom field restricted or not. Returns the row; toggling back undoes it. */
export async function setFieldRestricted(actor: TeamActor, fieldId: string, restricted: boolean): Promise<FieldAccessRow> {
  assertManager(actor);
  const def = await prisma.fieldDefinition.findUnique({ where: { id: fieldId } });
  if (!def || def.organisationId !== actor.organisationId) throw new TeamError('Field not found.', 404);
  await prisma.fieldDefinition.update({ where: { id: def.id }, data: { restricted } });
  const row = (await listFieldAccess(actor.organisationId)).find((r) => r.id === def.id);
  return row!;
}
