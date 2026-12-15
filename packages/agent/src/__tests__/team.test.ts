import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { listMemberships, prisma, switchOrganisation } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { Role } from '@prisma/client';
import {
  acceptInvitation,
  acceptInvite,
  brandingSchema,
  canEdit,
  canManage,
  cancelOwnerTransfer,
  changeMemberRole,
  createOrganisation,
  createOrganisationSchema,
  invitationsFor,
  inviteMember,
  inviteSchema,
  listFieldAccess,
  listTeam,
  memberUpdateSchema,
  pendingOwnerTransfer,
  removeMember,
  requestOwnerTransfer,
  resendInvite,
  respondToOwnerTransfer,
  restoreMember,
  setBranding,
  setFieldRestricted,
  setInviteRevoked,
  TeamError,
  type TeamActor,
} from '../team';

describe('team rules (no database needed)', () => {
  it('lets Owners and Admins manage', () => {
    expect(canManage('OWNER')).toBe(true);
    expect(canManage('ADMIN')).toBe(true);
    expect(canManage('MEMBER')).toBe(false);
    expect(canManage('VIEWER')).toBe(false);
    expect(canManage(undefined)).toBe(false);
  });

  it('lets everyone but a Viewer build dashboards (O3)', () => {
    expect(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'].map(canEdit)).toEqual([true, true, true, false]);
    expect(canEdit(undefined)).toBe(false);
  });

  it('never grants the Owner role by invite or role change (O3)', () => {
    expect(inviteSchema.safeParse({ email: 'a@b.co', role: 'OWNER' }).success).toBe(false);
    expect(memberUpdateSchema.safeParse({ role: 'OWNER' }).success).toBe(false);
    expect(inviteSchema.parse({ email: 'a@b.co', role: 'VIEWER' }).role).toBe('VIEWER');
  });

  it('lower-cases invite emails and defaults to Member', () => {
    expect(inviteSchema.parse({ email: '  Ada@Example.COM ' })).toEqual({ email: 'ada@example.com', role: 'MEMBER' });
    expect(inviteSchema.safeParse({ email: 'not an email' }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: 'a@b.co', role: 'GOD' }).success).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)('team members and invites', { timeout: 20_000 }, () => {
  let orgId: string;
  let otherOrgId: string;
  const userIds: string[] = [];
  const createdOrgIds: string[] = [];
  const tag = randomUUID().slice(0, 8);
  const email = (name: string) => `${name}-${tag}@example.test`;

  async function user(name: string, organisationId: string | null, role: Role = 'MEMBER') {
    const u = await prisma.user.create({
      data: {
        clerkId: `user_${name}_${tag}`,
        email: email(name),
        name,
        organisationId,
        role,
        ...(organisationId ? { memberships: { create: { organisationId, role } } } : {}),
      },
    });
    userIds.push(u.id);
    return u;
  }
  const actor = (u: { id: string; organisationId: string | null; role: Role }): TeamActor => ({
    id: u.id,
    organisationId: u.organisationId!,
    role: u.role,
  });
  const expectTeamError = async (p: Promise<unknown>, status: number, message?: RegExp) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TeamError);
    expect((err as TeamError).status).toBe(status);
    if (message) expect((err as TeamError).message).toMatch(message);
  };

  let owner: TeamActor;
  let admin: TeamActor;
  let member: TeamActor;
  let viewer: TeamActor;
  let outsider: TeamActor;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Team')).id;
    otherOrgId = (await createTestOrg(prisma, 'Team other')).id;
    owner = actor(await user('owner', orgId, 'OWNER'));
    admin = actor(await user('admin', orgId, 'ADMIN'));
    member = actor(await user('member', orgId, 'MEMBER'));
    viewer = actor(await user('viewer', orgId, 'VIEWER'));
    outsider = actor(await user('outsider', otherOrgId, 'OWNER'));
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const id of [...createdOrgIds, orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('lists the organisation’s members, Owners first, and no one else', async () => {
    const team = await listTeam(orgId);
    expect(team.members.map((m) => m.role)).toEqual(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
    expect(team.ownerTransfer).toBeNull();
    expect(team.members.map((m) => m.email)).not.toContain(email('outsider'));
  });

  it('invites, renews and accepts on first sign-in', async () => {
    const first = await inviteMember(admin, { email: email('newbie').toUpperCase(), role: 'MEMBER' });
    expect(first.created).toBe(true);
    expect(first.invite.email).toBe(email('newbie'));
    const again = await inviteMember(owner, { email: email('newbie'), role: 'ADMIN' });
    expect(again).toMatchObject({ created: false, invite: { id: first.invite.id, role: 'ADMIN' } });
    expect((await listTeam(orgId)).invites.map((i) => i.id)).toContain(first.invite.id);

    const newbie = await user('newbie', null);
    expect(await acceptInvite(newbie.id, [email('newbie')])).toBe(orgId);
    const joined = await prisma.user.findUniqueOrThrow({ where: { id: newbie.id } });
    expect(joined).toMatchObject({ organisationId: orgId, role: 'ADMIN' });
    expect((await listTeam(orgId)).invites.map((i) => i.id)).not.toContain(first.invite.id);
    // An accepted invite cannot be used again or revoked.
    expect(await acceptInvite(newbie.id, [email('newbie')])).toBeNull();
    await expectTeamError(setInviteRevoked(owner, first.invite.id, true), 409);
  });

  it('ignores revoked and lapsed invites at sign-in', async () => {
    const { invite } = await inviteMember(owner, { email: email('late'), role: 'MEMBER' });
    await setInviteRevoked(owner, invite.id, true);
    const late = await user('late', null);
    expect(await acceptInvite(late.id, [email('late')])).toBeNull();
    // Undo the revoke: it works again.
    expect((await setInviteRevoked(owner, invite.id, false)).revoked).toBe(false);
    const later = new Date(Date.now() + 15 * 86_400_000);
    expect(await acceptInvite(late.id, [email('late')], later)).toBeNull();
    expect(await acceptInvite(late.id, [email('late')])).toBe(orgId);
  });

  it('refuses invites from Members, Owner invites from Admins, and people already on the team', async () => {
    await expectTeamError(inviteMember(member, { email: email('x'), role: 'MEMBER' }), 403);
    await expectTeamError(inviteMember(viewer, { email: email('x'), role: 'VIEWER' }), 403);
    // The Owner role moves only by transfer (O3).
    await expectTeamError(inviteMember(admin, { email: email('x'), role: 'OWNER' as never }), 403);
    await expectTeamError(inviteMember(owner, { email: email('x'), role: 'OWNER' as never }), 400, /transfer/);
    await expectTeamError(inviteMember(owner, { email: email('member'), role: 'MEMBER' }), 409, /already on the team/);
  });

  it('lets someone in another organisation join as well, and keeps them there (F4.2)', async () => {
    const consultant = await user('consultant', otherOrgId, 'OWNER');
    const { invite } = await inviteMember(owner, { email: email('consultant'), role: 'MEMBER' });

    // Only the invited address sees it, and only while it is pending.
    expect(await invitationsFor(member.id, [email('member')])).toEqual([]);
    expect((await invitationsFor(consultant.id, [email('consultant')])).map((i) => i.id)).toEqual([invite.id]);
    await expectTeamError(acceptInvitation(consultant.id, invite.id, [email('someone-else')]), 404);

    expect(await acceptInvitation(consultant.id, invite.id, [email('consultant')])).toBe(orgId);
    await expectTeamError(acceptInvitation(consultant.id, invite.id, [email('consultant')]), 409);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: consultant.id } })).toMatchObject({ organisationId: orgId, role: 'MEMBER' });
    const memberships = await listMemberships(prisma, consultant.id);
    expect(memberships.map((m) => [m.organisationId, m.role, m.active])).toEqual([
      [orgId, 'MEMBER', true],
      [otherOrgId, 'OWNER', false],
    ]);
    // Both teams list them, each with its own role.
    expect((await listTeam(orgId)).members.find((m) => m.id === consultant.id)?.role).toBe('MEMBER');
    expect((await listTeam(otherOrgId)).members.find((m) => m.id === consultant.id)?.role).toBe('OWNER');

    // Switching needs a membership, and carries the role with it.
    expect(await switchOrganisation(prisma, consultant.id, otherOrgId)).toBe('OWNER');
    expect(await switchOrganisation(prisma, member.id, otherOrgId)).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).organisationId).toBe(orgId);
    expect(await switchOrganisation(prisma, consultant.id, orgId)).toBe('MEMBER');

    // Removed from the active one, they land in the one they still belong to.
    await removeMember(owner, consultant.id);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: consultant.id } })).toMatchObject({
      organisationId: otherOrgId,
      role: 'OWNER',
      removedFromOrganisationId: orgId,
    });
    // Undo brings the membership back without moving them.
    await restoreMember(owner, consultant.id, 'MEMBER');
    expect((await listMemberships(prisma, consultant.id)).map((m) => m.organisationId).sort()).toEqual([orgId, otherOrgId].sort());
    expect((await prisma.user.findUniqueOrThrow({ where: { id: consultant.id } })).organisationId).toBe(otherOrgId);
  });

  it('starts a client organisation managed by the agency, only for its Owners and Admins (F4.2)', async () => {
    const agent = await user('agent', orgId, 'ADMIN');
    const client = await createOrganisation(actor(agent), createOrganisationSchema.parse({ name: 'Client Co' }));
    createdOrgIds.push(client.id);
    expect(client.managedBy).toMatch(/^Team/);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: agent.id } });
    expect(after).toMatchObject({ organisationId: client.id, role: 'OWNER' });
    // Still an Admin at the agency.
    expect((await listMemberships(prisma, agent.id)).find((m) => m.organisationId === orgId)?.role).toBe('ADMIN');
    // Managing gives the agency no access by itself: its other people are not members.
    expect((await listTeam(client.id)).members.map((m) => m.id)).toEqual([agent.id]);

    const plain = await createOrganisation(actor(await user('starter', orgId, 'MEMBER')), { name: 'Side project', managed: true });
    createdOrgIds.push(plain.id);
    expect(plain.managedBy).toBeNull();

    expect(createOrganisationSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(createOrganisationSchema.safeParse({ name: 'Fine', extra: 1 }).success).toBe(false);
  });

  it('sets a report logo for Owners and Admins, https only, with undo (F4.2)', async () => {
    expect(brandingSchema.safeParse({ brandLogoUrl: 'http://example.com/logo.png' }).success).toBe(false);
    expect(brandingSchema.safeParse({ brandLogoUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(brandingSchema.safeParse({ brandLogoUrl: null }).success).toBe(true);
    await expectTeamError(setBranding(member, { brandLogoUrl: 'https://cdn.example.com/a.png' }), 403);
    const set = await setBranding(admin, { brandLogoUrl: 'https://cdn.example.com/a.png' });
    expect(set).toEqual({ brandLogoUrl: 'https://cdn.example.com/a.png', previous: null });
    await setBranding(admin, { brandLogoUrl: set.previous });
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: orgId } })).brandLogoUrl).toBeNull();
  });

  it('never touches another organisation’s invites or members', async () => {
    const { invite } = await inviteMember(owner, { email: email('guarded'), role: 'MEMBER' });
    await expectTeamError(setInviteRevoked(outsider, invite.id, true), 404);
    await expectTeamError(changeMemberRole(outsider, member.id, 'ADMIN'), 404);
    await expectTeamError(removeMember(outsider, member.id), 404);
    expect((await listTeam(otherOrgId)).invites).toEqual([]);
  });

  it('changes roles with undo, and keeps an Owner', async () => {
    const promoted = await changeMemberRole(admin, member.id, 'ADMIN');
    expect(promoted).toMatchObject({ member: { role: 'ADMIN' }, previousRole: 'MEMBER' });
    await changeMemberRole(admin, member.id, promoted.previousRole);
    await expectTeamError(changeMemberRole(member, admin.id, 'MEMBER'), 403);
    await expectTeamError(changeMemberRole(admin, owner.id, 'MEMBER'), 403);
    await expectTeamError(changeMemberRole(admin, member.id, 'OWNER' as never), 403);
    await expectTeamError(changeMemberRole(owner, member.id, 'OWNER' as never), 400, /transfer/);
    await expectTeamError(changeMemberRole(viewer, member.id, 'VIEWER'), 403);
    // The Owner cannot step down without handing ownership on.
    await expectTeamError(changeMemberRole(owner, owner.id, 'ADMIN'), 400, /Transfer ownership/);
    // An Admin can make someone a Viewer and back.
    const demoted = await changeMemberRole(admin, member.id, 'VIEWER');
    expect(demoted).toMatchObject({ member: { role: 'VIEWER' }, previousRole: 'MEMBER' });
    await changeMemberRole(admin, member.id, demoted.previousRole);
  });

  it('removes a member with undo, and never the last Owner', async () => {
    const gone = await removeMember(admin, member.id);
    expect(gone.member.role).toBe('MEMBER');
    expect((await listTeam(orgId)).members.map((m) => m.id)).not.toContain(member.id);
    // Another organisation cannot claim them through undo.
    await expectTeamError(restoreMember(outsider, member.id, 'MEMBER'), 404);
    await restoreMember(admin, member.id, 'MEMBER');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).organisationId).toBe(orgId);

    await expectTeamError(removeMember(admin, owner.id), 403);
    await expectTeamError(removeMember(owner, owner.id), 400, /Transfer ownership/);
    await expectTeamError(removeMember(viewer, member.id), 403);
  });

  it('resends a waiting invite with a fresh seven days, Owners and Admins only (O3)', async () => {
    const sent = new Date('2026-12-01T00:00:00Z');
    const { invite } = await inviteMember(owner, { email: email('resend'), role: 'VIEWER' }, sent);
    expect(new Date(invite.expiresAt).getTime() - sent.getTime()).toBe(7 * 86_400_000);

    const later = new Date('2026-12-10T00:00:00Z'); // lapsed by now
    const again = await resendInvite(admin, invite.id, later);
    expect(again).toMatchObject({ id: invite.id, role: 'VIEWER', invitedBy: 'admin' });
    expect(new Date(again.expiresAt).getTime() - later.getTime()).toBe(7 * 86_400_000);

    await expectTeamError(resendInvite(member, invite.id), 403);
    await expectTeamError(resendInvite(viewer, invite.id), 403);
    await expectTeamError(resendInvite(outsider, invite.id), 404);
    await setInviteRevoked(owner, invite.id, true);
    await expectTeamError(resendInvite(owner, invite.id), 409, /Restore it/);
  });

  it('transfers ownership only to an Admin who accepts, and the old Owner becomes an Admin (O3)', async () => {
    const roleOf = async (id: string) =>
      (await prisma.membership.findUniqueOrThrow({ where: { userId_organisationId: { userId: id, organisationId: orgId } } })).role;

    // Only the Owner offers, and only to an Admin.
    await expectTeamError(requestOwnerTransfer(admin, member.id), 403);
    await expectTeamError(requestOwnerTransfer(viewer, admin.id), 403);
    await expectTeamError(requestOwnerTransfer(owner, member.id), 400, /only to an Admin/);
    await expectTeamError(requestOwnerTransfer(owner, owner.id), 400);
    await expectTeamError(requestOwnerTransfer(owner, outsider.id), 404);

    // Declined: nothing changes.
    await requestOwnerTransfer(owner, admin.id);
    await expectTeamError(respondToOwnerTransfer(member, true), 404);
    await respondToOwnerTransfer(admin, false);
    expect(await pendingOwnerTransfer(orgId)).toBeNull();
    expect(await roleOf(owner.id)).toBe('OWNER');

    // Withdrawn by the Owner.
    await requestOwnerTransfer(owner, admin.id);
    await cancelOwnerTransfer(owner);
    await expectTeamError(respondToOwnerTransfer(admin, true), 404);

    // Lapses after seven days.
    const offered = new Date();
    await requestOwnerTransfer(owner, admin.id, offered);
    await expectTeamError(respondToOwnerTransfer(admin, true, new Date(offered.getTime() + 8 * 86_400_000)), 404);

    // Withdrawn when the Admin stops being one.
    await requestOwnerTransfer(owner, admin.id);
    await changeMemberRole(owner, admin.id, 'MEMBER');
    expect(await pendingOwnerTransfer(orgId)).toBeNull();
    await changeMemberRole(owner, admin.id, 'ADMIN');

    // Accepted: the roles swap, and the team shows it.
    const offer = await requestOwnerTransfer(owner, admin.id);
    expect(offer).toMatchObject({ fromUserId: owner.id, toUserId: admin.id, toName: 'admin' });
    expect((await listTeam(orgId)).ownerTransfer?.toUserId).toBe(admin.id);
    await respondToOwnerTransfer(admin, true);
    expect([await roleOf(admin.id), await roleOf(owner.id)]).toEqual(['OWNER', 'ADMIN']);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).role).toBe('OWNER');
    expect(await prisma.membership.count({ where: { organisationId: orgId, role: 'OWNER' } })).toBe(1);
    expect(await pendingOwnerTransfer(orgId)).toBeNull();

    // The former Owner can no longer offer it; the new Owner can hand it back.
    const newOwner = { ...admin, role: 'OWNER' as const };
    const formerOwner = { ...owner, role: 'ADMIN' as const };
    await expectTeamError(requestOwnerTransfer(formerOwner, admin.id), 403);
    await requestOwnerTransfer(newOwner, owner.id);
    await respondToOwnerTransfer(formerOwner, true);
    expect([await roleOf(owner.id), await roleOf(admin.id)]).toEqual(['OWNER', 'ADMIN']);
  });

  it('restricts custom fields, Owners and Admins only, in one organisation', async () => {
    const [mine, theirs] = await Promise.all(
      [orgId, otherOrgId].map((organisationId) =>
        prisma.fieldDefinition.create({ data: { organisationId, entity: 'employee', key: 'bonus', label: 'Bonus', type: 'number' } }),
      ),
    );
    const before = await listFieldAccess(orgId);
    expect(before.find((r) => r.key === 'offer.baseSalary')).toMatchObject({ restricted: true, fixed: true });
    expect(before.find((r) => r.id === mine!.id)).toMatchObject({ key: 'employee.attr.bonus', restricted: false, dataset: 'Employees' });

    await expectTeamError(setFieldRestricted(member, mine!.id, true), 403);
    await expectTeamError(setFieldRestricted(owner, theirs!.id, true), 404);
    expect((await setFieldRestricted(admin, mine!.id, true)).restricted).toBe(true);
    expect((await prisma.fieldDefinition.findUniqueOrThrow({ where: { id: theirs!.id } })).restricted).toBe(false);
  });
});
