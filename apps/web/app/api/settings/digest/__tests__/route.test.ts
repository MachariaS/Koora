import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, agent, VersionError } = vi.hoisted(() => {
  class VersionError extends Error {
    constructor(
      message: string,
      readonly status = 400,
    ) {
      super(message);
    }
  }
  return {
    db: { user: { findUnique: vi.fn() } },
    agent: { getDigestSettings: vi.fn(), saveDigestSettings: vi.fn() },
    VersionError,
  };
});

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ ...agent, VersionError }));

import { GET, PUT } from '../route';

const put = (body: unknown) =>
  new NextRequest('http://localhost/api/settings/digest', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
});

describe('digest settings routes', () => {
  it('reads the caller organisation’s settings', async () => {
    agent.getDigestSettings.mockResolvedValue({ enabled: false });
    const res = await GET();
    expect(await res.json()).toEqual({ digest: { enabled: false } });
    expect(agent.getDigestSettings).toHaveBeenCalledWith('org1');
  });

  it('saves within the caller organisation, lower-casing recipients', async () => {
    agent.saveDigestSettings.mockResolvedValue({ enabled: true });
    const res = await PUT(put({ enabled: true, dayOfWeek: 1, hour: 6, recipients: ['A@B.co'] }));
    expect(res.status).toBe(200);
    expect(agent.saveDigestSettings).toHaveBeenCalledWith('org1', 'u1', { enabled: true, dayOfWeek: 1, hour: 6, recipients: ['a@b.co'] });
  });

  it('rejects a bad body and passes on a recipient error', async () => {
    expect((await PUT(put({ enabled: true, dayOfWeek: 1, hour: 6, recipients: [] }))).status).toBe(422);
    expect((await PUT(put({ enabled: true, dayOfWeek: 9, hour: 6, recipients: ['a@b.co'] }))).status).toBe(422);
    agent.saveDigestSettings.mockRejectedValue(new VersionError('Only Koora users in this organisation can receive the digest.'));
    const res = await PUT(put({ enabled: true, dayOfWeek: 1, hour: 6, recipients: ['x@y.co'] }));
    expect(res.status).toBe(400);
  });

  it('needs a signed-in organisation user', async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect((await GET()).status).toBeGreaterThanOrEqual(400);
    expect(agent.getDigestSettings).not.toHaveBeenCalled();
  });
});

describe('digest roles (F3.6)', () => {
  it('refuses Members a change', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await PUT(put({ enabled: true, dayOfWeek: 1, hour: 6, recipients: ['a@b.co'] }))).status).toBe(403);
  });
});
