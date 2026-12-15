import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, agent, email } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, organisation: { findUnique: vi.fn() } },
  agent: {
    listTeam: vi.fn(),
    inviteMember: vi.fn(),
    changeMemberRole: vi.fn(),
    removeMember: vi.fn(),
    restoreMember: vi.fn(),
    setInviteRevoked: vi.fn(),
    resendInvite: vi.fn(),
    requestOwnerTransfer: vi.fn(),
    cancelOwnerTransfer: vi.fn(),
    respondToOwnerTransfer: vi.fn(),
    listFieldAccess: vi.fn(),
    setFieldRestricted: vi.fn(),
  },
  email: { sendEmail: vi.fn(), emailConfigured: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
// The real schemas, rules and TeamError; the database work is mocked.
vi.mock('@koora/agent', async () => {
  const actual = await vi.importActual<object>('@koora/agent');
  return { ...actual, ...agent };
});
vi.mock('@/lib/email', async () => ({ ...(await vi.importActual<object>('@/lib/email')), ...email }));

import { TeamError } from '@koora/agent';
import { GET, POST } from '../route';
import { DELETE as removeRoute, PATCH as roleRoute } from '../members/[id]/route';
import { POST as restoreRoute } from '../members/restore/route';
import { PATCH as inviteRoute } from '../invites/[id]/route';
import { POST as resendRoute } from '../invites/[id]/resend/route';
import { DELETE as cancelTransfer, PATCH as answerTransfer, POST as offerTransfer } from '../owner-transfer/route';
import { GET as fieldsRoute } from '../fields/route';
import { PATCH as fieldRoute } from '../fields/[id]/route';

const params = { params: Promise.resolve({ id: 'x1' }) };
const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const owner = { id: 'u1', organisationId: 'org1', role: 'OWNER' };
const member = { id: 'u2', organisationId: 'org1', role: 'MEMBER' };
const invite = { id: 'i1', email: 'new@acme.co', role: 'MEMBER', invitedBy: 'Ana', expiresAt: '2027-01-01T00:00:00.000Z', revoked: false };

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue(owner);
  db.organisation.findUnique.mockResolvedValue({ name: 'Acme' });
  email.emailConfigured.mockReturnValue(false);
  email.sendEmail.mockResolvedValue({ sent: false, reason: 'not configured' });
});

describe('team routes (F3.6)', () => {
  it('lists the caller organisation’s team with what the caller may do', async () => {
    agent.listTeam.mockResolvedValue({ members: [], invites: [] });
    expect(await (await GET()).json()).toEqual({
      members: [],
      invites: [],
      me: { id: 'u1', role: 'OWNER' },
      canManage: true,
      emailConfigured: false,
    });
    expect(agent.listTeam).toHaveBeenCalledWith('org1');

    db.user.findUnique.mockResolvedValue(member);
    expect((await (await GET()).json()).canManage).toBe(false);
  });

  it('invites by email, lower-cased, and returns a link when email is not set up', async () => {
    agent.inviteMember.mockResolvedValue({ invite, created: true });
    const res = await POST(req('/api/team', 'POST', { email: ' New@Acme.co ', role: 'MEMBER' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ invite, created: true, emailed: false, signUpUrl: 'http://localhost/sign-up' });
    expect(agent.inviteMember).toHaveBeenCalledWith(owner, { email: 'new@acme.co', role: 'MEMBER' });
    const sent = email.sendEmail.mock.calls[0][0];
    expect(sent.to).toEqual(['new@acme.co']);
    expect(sent.subject).toContain('Acme');
    expect(sent.text).toContain('http://localhost/sign-up');
  });

  it('says when the invite went by email, and 200s a renewal', async () => {
    agent.inviteMember.mockResolvedValue({ invite, created: false });
    email.sendEmail.mockResolvedValue({ sent: true });
    const res = await POST(req('/api/team', 'POST', { email: 'new@acme.co' }));
    expect(res.status).toBe(200);
    expect((await res.json()).emailed).toBe(true);
  });

  it('validates the invite and passes on refusals', async () => {
    expect((await POST(req('/api/team', 'POST', { email: 'not-an-email' }))).status).toBe(422);
    expect((await POST(req('/api/team', 'POST', { email: 'a@b.co', role: 'KING' }))).status).toBe(422);
    expect(agent.inviteMember).not.toHaveBeenCalled();

    agent.inviteMember.mockRejectedValue(new TeamError('Only Owners and Admins can manage the team.', 403));
    db.user.findUnique.mockResolvedValue(member);
    const res = await POST(req('/api/team', 'POST', { email: 'a@b.co' }));
    expect(res.status).toBe(403);
    expect(email.sendEmail).not.toHaveBeenCalled();
  });

  it('changes a role, removes and restores a member as the caller', async () => {
    agent.changeMemberRole.mockResolvedValue({ member: { id: 'x1', role: 'ADMIN' }, previousRole: 'MEMBER' });
    const res = await roleRoute(req('/api/team/members/x1', 'PATCH', { role: 'ADMIN' }), params);
    expect(await res.json()).toEqual({ member: { id: 'x1', role: 'ADMIN' }, previousRole: 'MEMBER' });
    expect(agent.changeMemberRole).toHaveBeenCalledWith(owner, 'x1', 'ADMIN');
    expect((await roleRoute(req('/api/team/members/x1', 'PATCH', { role: 'BOSS' }), params)).status).toBe(422);

    agent.removeMember.mockResolvedValue({ member: { id: 'x1' } });
    await removeRoute(req('/api/team/members/x1', 'DELETE'), params);
    expect(agent.removeMember).toHaveBeenCalledWith(owner, 'x1');

    agent.restoreMember.mockResolvedValue({ member: { id: 'x1' } });
    await restoreRoute(req('/api/team/members/restore', 'POST', { userId: 'x1', role: 'MEMBER' }));
    expect(agent.restoreMember).toHaveBeenCalledWith(owner, 'x1', 'MEMBER');
  });

  it('maps team errors to their status', async () => {
    agent.removeMember.mockRejectedValue(new TeamError('An organisation needs at least one Owner.', 400));
    const res = await removeRoute(req('/api/team/members/x1', 'DELETE'), params);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'An organisation needs at least one Owner.' });

    agent.setInviteRevoked.mockRejectedValue(new TeamError('Not found.', 404));
    expect((await inviteRoute(req('/api/team/invites/x1', 'PATCH', { revoked: true }), params)).status).toBe(404);
  });

  it('revokes and restores an invite', async () => {
    agent.setInviteRevoked.mockResolvedValue({ ...invite, revoked: true });
    await inviteRoute(req('/api/team/invites/x1', 'PATCH', { revoked: true }), params);
    expect(agent.setInviteRevoked).toHaveBeenCalledWith(owner, 'x1', true);
    expect((await inviteRoute(req('/api/team/invites/x1', 'PATCH', { revoked: 'yes' }), params)).status).toBe(422);
  });

  it('shows and sets field restrictions only for Owners and Admins', async () => {
    agent.listFieldAccess.mockResolvedValue([{ id: null, key: 'offer.baseSalary', restricted: true, fixed: true }]);
    expect((await (await fieldsRoute()).json()).fields).toHaveLength(1);
    expect(agent.listFieldAccess).toHaveBeenCalledWith('org1');

    agent.setFieldRestricted.mockResolvedValue({ id: 'x1', restricted: true });
    await fieldRoute(req('/api/team/fields/x1', 'PATCH', { restricted: true }), params);
    expect(agent.setFieldRestricted).toHaveBeenCalledWith(owner, 'x1', true);

    db.user.findUnique.mockResolvedValue(member);
    expect((await fieldsRoute()).status).toBe(403);
  });

  it('requires a signed-in user with an organisation', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u3', organisationId: null, role: 'MEMBER' });
    expect((await GET()).status).toBe(400);
    expect((await POST(req('/api/team', 'POST', { email: 'a@b.co' }))).status).toBe(400);
    expect(agent.listTeam).not.toHaveBeenCalled();
  });

  it('resends an invite and emails it again (O3)', async () => {
    agent.resendInvite.mockResolvedValue(invite);
    const res = await resendRoute(req('/api/team/invites/x1/resend', 'POST'), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ invite, emailed: false, signUpUrl: 'http://localhost/sign-up' });
    expect(agent.resendInvite).toHaveBeenCalledWith(owner, 'x1');
    expect(email.sendEmail.mock.calls[0][0].to).toEqual(['new@acme.co']);

    agent.resendInvite.mockRejectedValue(new TeamError('This invite was revoked. Restore it to send it again.', 409));
    expect((await resendRoute(req('/api/team/invites/x1/resend', 'POST'), params)).status).toBe(409);
  });

  it('offers, withdraws and answers an ownership transfer (O3)', async () => {
    const transfer = {
      fromUserId: 'u1', fromName: 'Ana', toUserId: 'u3', toName: 'Ben',
      requestedAt: '2026-12-15T00:00:00.000Z', expiresAt: '2026-12-22T00:00:00.000Z',
    };
    agent.requestOwnerTransfer.mockResolvedValue(transfer);
    const offered = await offerTransfer(req('/api/team/owner-transfer', 'POST', { userId: 'u3' }));
    expect(offered.status).toBe(201);
    expect(await offered.json()).toEqual({ ownerTransfer: transfer });
    expect(agent.requestOwnerTransfer).toHaveBeenCalledWith(owner, 'u3');
    expect((await offerTransfer(req('/api/team/owner-transfer', 'POST', { userId: 'u3', extra: 1 }))).status).toBe(422);

    agent.cancelOwnerTransfer.mockResolvedValue(transfer);
    expect(await (await cancelTransfer()).json()).toEqual({ ownerTransfer: null });

    agent.respondToOwnerTransfer.mockResolvedValue(transfer);
    expect(await (await answerTransfer(req('/api/team/owner-transfer', 'PATCH', { accept: true }))).json()).toEqual({ accepted: true });
    expect(agent.respondToOwnerTransfer).toHaveBeenCalledWith(owner, true);
    expect((await answerTransfer(req('/api/team/owner-transfer', 'PATCH', { accept: 'yes' }))).status).toBe(422);

    agent.requestOwnerTransfer.mockRejectedValue(new TeamError('Only the Owner can transfer ownership.', 403));
    expect((await offerTransfer(req('/api/team/owner-transfer', 'POST', { userId: 'u3' }))).status).toBe(403);
  });
});
