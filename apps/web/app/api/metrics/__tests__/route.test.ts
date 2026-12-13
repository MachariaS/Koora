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
    agent: { listOrgMetrics: vi.fn(), setOrgMetricArchived: vi.fn() },
    VersionError,
  };
});

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ ...agent, VersionError }));

import { GET } from '../route';
import { PATCH } from '../[id]/route';

const params = { params: Promise.resolve({ id: 'm1' }) };
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/metrics/m1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
});

describe('metric registry routes', () => {
  it('lists the caller organisation’s metrics', async () => {
    agent.listOrgMetrics.mockResolvedValue([{ id: 'm1' }]);
    const res = await GET(new NextRequest('http://localhost/api/metrics?archived=1'));
    expect(await res.json()).toEqual({ metrics: [{ id: 'm1' }] });
    expect(agent.listOrgMetrics).toHaveBeenCalledWith('org1', { includeArchived: true });
  });

  it('archives within the caller organisation', async () => {
    agent.setOrgMetricArchived.mockResolvedValue({ id: 'm1', archived: true });
    const res = await PATCH(patch({ archived: true }), params);
    expect(res.status).toBe(200);
    expect(agent.setOrgMetricArchived).toHaveBeenCalledWith('org1', 'm1', true);
  });

  it('rejects a bad body and maps not found', async () => {
    expect((await PATCH(patch({ archived: 'yes' }), params)).status).toBe(422);
    agent.setOrgMetricArchived.mockRejectedValue(new VersionError('Not found.', 404));
    expect((await PATCH(patch({ archived: false }), params)).status).toBe(404);
  });

  it('needs a signed-in organisation member', async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect((await GET(new NextRequest('http://localhost/api/metrics'))).status).toBe(400);
  });
});

describe('metric registry roles (F3.6)', () => {
  it('refuses Members a change', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await PATCH(patch({ archived: true }), params)).status).toBe(403);
  });
});
