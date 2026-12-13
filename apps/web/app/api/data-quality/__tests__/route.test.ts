import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  analytics: { getDataQuality: vi.fn(), setEmployeeStartDate: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', () => analytics);

import { GET } from '../route';
import { PATCH } from '../employees/[id]/route';

const params = { params: Promise.resolve({ id: 'e1' }) };
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/data-quality/employees/e1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
});

describe('data quality routes', () => {
  it('reports on the caller organisation', async () => {
    analytics.getDataQuality.mockResolvedValue({ issues: [] });
    expect(await (await GET()).json()).toEqual({ report: { issues: [] } });
    expect(analytics.getDataQuality).toHaveBeenCalledWith('org1');
  });

  it('sets a start date as midnight UTC within the caller organisation', async () => {
    analytics.setEmployeeStartDate.mockResolvedValue({ id: 'e1', startDate: '2024-03-01T00:00:00.000Z', previousStartDate: null });
    const res = await PATCH(patch({ startDate: '2024-03-01' }), params);
    expect(res.status).toBe(200);
    expect(analytics.setEmployeeStartDate).toHaveBeenCalledWith('org1', 'e1', new Date('2024-03-01T00:00:00Z'));
  });

  it('clears it again for undo', async () => {
    analytics.setEmployeeStartDate.mockResolvedValue({ id: 'e1', startDate: null, previousStartDate: '2024-03-01T00:00:00.000Z' });
    expect((await PATCH(patch({ startDate: null }), params)).status).toBe(200);
    expect(analytics.setEmployeeStartDate).toHaveBeenCalledWith('org1', 'e1', null);
  });

  it('rejects bad dates and someone else’s employee', async () => {
    expect((await PATCH(patch({ startDate: 'soon' }), params)).status).toBe(422);
    expect((await PATCH(patch({ startDate: '2999-01-01' }), params)).status).toBe(422);
    analytics.setEmployeeStartDate.mockResolvedValue(null);
    expect((await PATCH(patch({ startDate: '2024-03-01' }), params)).status).toBe(404);
  });
});

describe('data quality roles (F3.6)', () => {
  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await GET()).status).toBe(403);
    expect((await PATCH(patch({ startDate: '2024-03-01' }), params)).status).toBe(403);
    expect(analytics.setEmployeeStartDate).not.toHaveBeenCalled();
  });
});
