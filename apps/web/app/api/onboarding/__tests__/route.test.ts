import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, agent, mail, session } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, organisation: { findUnique: vi.fn() } },
  agent: { createOnboardedOrganisation: vi.fn(), inviteMember: vi.fn() },
  mail: { sendInviteEmail: vi.fn() },
  session: { userId: 'clerk_1' as string | null },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: session.userId }) }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db, recordAudit: vi.fn() }));
vi.mock('@koora/agent', async () => ({ ...(await vi.importActual<object>('@koora/agent')), ...agent }));
vi.mock('@/lib/invite-email', () => mail);

import { TeamError } from '@koora/agent';
import { POST } from '../route';

const req = (body: unknown) =>
  new NextRequest('http://localhost/api/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/onboarding (O1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.userId = 'clerk_1';
    db.user.findUnique.mockResolvedValue({ id: 'u1', email: 'me@acme.example' });
    agent.createOnboardedOrganisation.mockResolvedValue({ id: 'org1', name: 'Acme', dashboardId: 'd1' });
    agent.inviteMember.mockImplementation(async (_actor, input) => ({ invite: { id: 'i1', email: input.email, role: input.role }, created: true }));
    mail.sendInviteEmail.mockResolvedValue({ emailed: true, signUpUrl: 'x' });
  });

  it('needs a signed-in person and a name', async () => {
    session.userId = null;
    expect((await POST(req({ organisation: { name: 'Acme' } }))).status).toBe(401);
    session.userId = 'clerk_1';
    expect((await POST(req({ organisation: { name: '' } }))).status).toBe(422);
    expect((await POST(req({ organisation: { name: 'Acme' }, sneaky: 1 }))).status).toBe(422);
    expect(agent.createOnboardedOrganisation).not.toHaveBeenCalled();
  });

  it('creates the organisation with the dashboard for its goals, then invites', async () => {
    const res = await POST(
      req({
        organisation: { name: 'Acme' },
        context: { goals: ['HIRING'], systemsUsed: { ats: 'Greenhouse' } },
        invites: [
          { email: 'Colleague@Acme.example', role: 'ADMIN' },
          { email: 'me@acme.example', role: 'MEMBER' },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ organisationId: 'org1', dashboardId: 'd1', suggestedConnectors: ['GREENHOUSE'] });
    const [userId, , dashboard] = agent.createOnboardedOrganisation.mock.calls[0];
    expect(userId).toBe('u1');
    expect(dashboard.name).toBe('Recruitment Funnel');
    expect(dashboard.layoutConfig.widgets.length).toBeGreaterThan(0);
    // Their own address is skipped; the colleague is invited by the new Owner.
    expect(agent.inviteMember).toHaveBeenCalledTimes(1);
    expect(agent.inviteMember.mock.calls[0][0]).toEqual({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
    expect(body.invites).toEqual([{ email: 'colleague@acme.example', emailed: true }]);
  });

  it('refuses a second organisation, and reports an invite that fails without failing the sign-up', async () => {
    agent.createOnboardedOrganisation.mockRejectedValueOnce(new TeamError('You already belong to an organisation.', 409));
    expect((await POST(req({ organisation: { name: 'Acme' } }))).status).toBe(409);

    agent.inviteMember.mockRejectedValueOnce(new TeamError('This person is already on the team.', 409));
    const res = await POST(req({ organisation: { name: 'Acme' }, invites: [{ email: 'a@acme.example', role: 'MEMBER' }] }));
    expect(res.status).toBe(201);
    expect((await res.json()).invites[0]).toMatchObject({ emailed: false, error: 'This person is already on the team.' });
  });
});
