import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  analytics: { getDataQuality: vi.fn(), setEmployeeStartDate: vi.fn(), setValueMeaning: vi.fn(), removeValueMeaning: vi.fn(), ValueMeaningError: class extends Error {} },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', () => analytics);

import { GET } from '../route';
import { PATCH } from '../employees/[id]/route';
import { POST } from '../values/route';
import { DELETE } from '../values/[id]/route';

const params = { params: Promise.resolve({ id: 'e1' }) };
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/data-quality/employees/e1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/data-quality/values', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const del = new Request('http://localhost/api/data-quality/values/e1', { method: 'DELETE' });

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
  it('sets and removes what a value means, within the caller organisation', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
    analytics.setValueMeaning.mockResolvedValue({ id: 'm1', people: 2 });
    expect((await POST(post({ field: 'employmentType', value: 'Zero hours', meaning: 'PART_TIME' }))).status).toBe(200);
    expect(analytics.setValueMeaning).toHaveBeenCalledWith('org1', 'employmentType', 'Zero hours', 'PART_TIME');
    expect((await POST(post({ field: 'salary', value: 'x', meaning: 'PART_TIME' }))).status).toBe(422);
    analytics.setValueMeaning.mockRejectedValue(new analytics.ValueMeaningError('no'));
    expect((await POST(post({ field: 'status', value: 'x', meaning: 'NOPE' }))).status).toBe(400);

    analytics.removeValueMeaning.mockResolvedValueOnce({ field: 'status', value: 'x', people: 0 }).mockResolvedValueOnce(null);
    expect((await DELETE(del, params)).status).toBe(200);
    expect((await DELETE(del, params)).status).toBe(404);
    expect(analytics.removeValueMeaning).toHaveBeenCalledWith('org1', 'e1');
  });

  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await GET()).status).toBe(403);
    expect((await PATCH(patch({ startDate: '2024-03-01' }), params)).status).toBe(403);
    expect((await POST(post({ field: 'status', value: 'x', meaning: 'ACTIVE' }))).status).toBe(403);
    expect((await DELETE(del, params)).status).toBe(403);
    expect(analytics.setEmployeeStartDate).not.toHaveBeenCalled();
    expect(analytics.setValueMeaning).not.toHaveBeenCalled();
  });
});
