import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { Role } from '@prisma/client';
import {
  acceptInvite,
  canManage,
  changeMemberRole,
  inviteMember,
  inviteSchema,
  listFieldAccess,
  listTeam,
  removeMember,
  restoreMember,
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
  const tag = randomUUID().slice(0, 8);
  const email = (name: string) => `${name}-${tag}@example.test`;

  async function user(name: string, organisationId: string | null, role: Role = 'MEMBER') {
    const u = await prisma.user.create({
      data: { clerkId: `user_${name}_${tag}`, email: email(name), name, organisationId, role },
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
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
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

  it('refuses invites from Members, Owner invites from Admins, and people already in an organisation', async () => {
    await expectTeamError(inviteMember(member, { email: email('x'), role: 'MEMBER' }), 403);
    await expectTeamError(inviteMember(admin, { email: email('x'), role: 'OWNER' }), 403);
    await expectTeamError(inviteMember(owner, { email: email('member'), role: 'MEMBER' }), 409, /already on the team/);
    await expectTeamError(inviteMember(owner, { email: email('outsider'), role: 'MEMBER' }), 409, /another Koora organisation/);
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
