import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  analytics: { getCustomMetricFields: vi.fn(), BUILTIN_DIMENSION_LINKS: { 'employee.location': 'location' } },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', () => analytics);

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
});

describe('GET /api/metric-fields', () => {
  it('lists the caller organisation’s custom fields and the built-in dimensions', async () => {
    const fields = { 'employee.attr.cost_centre': { label: 'Cost centre', model: 'employee' } };
    analytics.getCustomMetricFields.mockResolvedValue(fields);
    expect(await (await GET()).json()).toEqual({ fields, builtinDimensions: { 'employee.location': 'location' } });
    expect(analytics.getCustomMetricFields).toHaveBeenCalledWith('org1');
  });

  it('refuses a user with no organisation', async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect((await GET()).status).toBeGreaterThanOrEqual(400);
    expect(analytics.getCustomMetricFields).not.toHaveBeenCalled();
  });
});
