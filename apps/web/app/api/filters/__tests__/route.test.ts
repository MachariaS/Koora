import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, listFilterValues } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  listFilterValues: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', () => ({ listFilterValues, accessForRole: (role: string) => ({ restricted: role === 'OWNER' || role === 'ADMIN' }) }));

import { GET } from '../route';

const get = (query: string) => GET(new NextRequest(`http://localhost/api/filters${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
});

describe('GET /api/filters', () => {
  it('lists values for the caller organisation with the caller’s access', async () => {
    listFilterValues.mockResolvedValue({ values: ['Nairobi'], more: false });
    const res = await get('?field=employee.location&q=nai');
    expect(await res.json()).toEqual({ values: ['Nairobi'], more: false });
    expect(listFilterValues).toHaveBeenCalledWith('org1', 'employee.location', { restricted: false }, 'nai');
  });

  it('answers 404 for a field that is missing, restricted or not a filter', async () => {
    listFilterValues.mockResolvedValue(null);
    expect((await get('?field=employee.fullName')).status).toBe(404);
    expect((await get('')).status).toBe(404);
    expect((await get(`?field=${'x'.repeat(201)}`)).status).toBe(404);
    expect(listFilterValues).toHaveBeenCalledTimes(1);
  });

  it('needs an organisation', async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect((await get('?field=employee.location')).status).toBeGreaterThanOrEqual(400);
    expect(listFilterValues).not.toHaveBeenCalled();
  });
});
