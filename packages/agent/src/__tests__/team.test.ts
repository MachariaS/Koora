import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { listMemberships, prisma, switchOrganisation } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { Role } from '@prisma/client';
import {
  acceptInvitation,
  acceptInvite,
  brandingSchema,
  canManage,
  changeMemberRole,
  createOrganisation,
  createOrganisationSchema,
  invitationsFor,
  inviteMember,
  inviteSchema,
  listFieldAccess,
  listTeam,
  removeMember,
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
    expect(canManage(undefined)).toBe(false);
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
  let outsider: TeamActor;

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Team')).id;
    otherOrgId = (await createTestOrg(prisma, 'Team other')).id;
    owner = actor(await user('owner', orgId, 'OWNER'));
    admin = actor(await user('admin', orgId, 'ADMIN'));
    member = actor(await user('member', orgId, 'MEMBER'));
    outsider = actor(await user('outsider', otherOrgId, 'OWNER'));
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    for (const id of [...createdOrgIds, orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('lists the organisation’s members, Owners first, and no one else', async () => {
    const team = await listTeam(orgId);
    expect(team.members.map((m) => m.role)).toEqual(['OWNER', 'ADMIN', 'MEMBER']);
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
    await expectTeamError(inviteMember(admin, { email: email('x'), role: 'OWNER' }), 403);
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
    await expectTeamError(changeMemberRole(admin, member.id, 'OWNER'), 403);
    await expectTeamError(changeMemberRole(owner, owner.id, 'ADMIN'), 400, /at least one Owner/);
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
    await expectTeamError(removeMember(owner, owner.id), 400, /at least one Owner/);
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
