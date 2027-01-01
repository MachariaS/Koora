import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { agent, auditMock, state } = vi.hoisted(() => ({
  agent: { getOrganisationProfile: vi.fn(), updateOrganisationProfile: vi.fn() },
  auditMock: vi.fn(),
  state: { role: 'OWNER' as string, signedIn: true },
}));

vi.mock('@koora/agent', async () => ({ ...(await vi.importActual<object>('@koora/agent')), ...agent }));
vi.mock('@/lib/audit', () => ({ audit: auditMock }));
vi.mock('@/lib/agent/session', async () => ({
  ...(await vi.importActual<object>('@/lib/agent/session')),
  requireOrgUser: async () =>
    state.signedIn
      ? { id: 'u1', organisationId: 'org1', role: state.role, name: 'Me', email: 'me@acme.co' }
      : NextResponse.json({ error: 'Sign in.' }, { status: 401 }),
}));

import { TeamError } from '@koora/agent';
import { GET, PATCH } from '../route';

const profile = {
  id: 'org1',
  name: 'Acme Clinics',
  contacts: { primary: { name: 'Wanjiru', email: 'w@acme.co', phone: null, address: null }, billing: null },
};

const PREFS = { timezone: 'Africa/Nairobi', currency: 'KES', fiscalYearStart: 1, dateFormat: 'DMY' };

const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/organisation/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'OWNER';
  state.signedIn = true;
  agent.getOrganisationProfile.mockResolvedValue(profile);
});

describe('GET /api/organisation/profile (O2)', () => {
  it('gives managers the contacts and the right to edit', async () => {
    const body = await (await GET()).json();
    expect(body).toEqual({ profile, canEdit: true });
    expect(agent.getOrganisationProfile).toHaveBeenCalledWith('org1');
  });

  it.each(['MEMBER', 'VIEWER'])('shows a %s the profile read-only, without contacts', async (role) => {
    state.role = role;
    const body = await (await GET()).json();
    expect(body.canEdit).toBe(false);
    expect(body.profile.contacts).toBeNull();
    expect(body.profile.name).toBe('Acme Clinics');
  });

  it('refuses someone signed out', async () => {
    state.signedIn = false;
    expect((await GET()).status).toBe(401);
  });
});

describe('PATCH /api/organisation/profile (O2)', () => {
  it('saves a section and logs the field names, not the values', async () => {
    agent.updateOrganisationProfile.mockResolvedValue({
      before: { ...profile, name: 'Acme' },
      after: profile,
      changed: ['name', 'industry'],
    });
    const res = await PATCH(patch({ section: 'profile', data: { name: 'Acme Clinics', industry: 'Healthcare' } }));
    expect(res.status).toBe(200);
    expect((await res.json()).changed).toEqual(['name', 'industry']);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1' }),
      'org.profile',
      { type: 'organisation', id: 'org1', label: 'Acme Clinics' },
      { section: 'profile', changed: ['name', 'industry'], previousName: 'Acme' },
    );
  });

  it('logs nothing when nothing changed', async () => {
    agent.updateOrganisationProfile.mockResolvedValue({ before: profile, after: profile, changed: [] });
    expect((await PATCH(patch({ section: 'preferences', data: PREFS }))).status).toBe(200);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('saves the start of the week on its own, as the weekly report does', async () => {
    agent.updateOrganisationProfile.mockResolvedValue({ before: profile, after: profile, changed: ['weekStart'] });
    expect((await PATCH(patch({ section: 'preferences', data: { weekStart: 7 } }))).status).toBe(200);
    expect(agent.updateOrganisationProfile).toHaveBeenCalledWith(expect.objectContaining({ organisationId: 'org1' }), { section: 'preferences', data: { weekStart: 7 } });
    for (const weekStart of [0, 8, 1.5, 'Monday']) expect((await PATCH(patch({ section: 'preferences', data: { weekStart } }))).status).toBe(422);
  });

  it('refuses a malformed body before touching anything', async () => {
    expect((await PATCH(patch({ section: 'billing', data: {} }))).status).toBe(422);
    expect((await PATCH(patch({ section: 'profile', data: { organisationId: 'org2' } }))).status).toBe(422);
    expect(agent.updateOrganisationProfile).not.toHaveBeenCalled();
  });

  it('passes on a refusal for a Member', async () => {
    state.role = 'MEMBER';
    agent.updateOrganisationProfile.mockRejectedValue(new TeamError('Only Owners and Admins can do that.', 403));
    expect((await PATCH(patch({ section: 'preferences', data: { ...PREFS, currency: 'USD' } }))).status).toBe(403);
    expect(auditMock).not.toHaveBeenCalled();
  });
});
