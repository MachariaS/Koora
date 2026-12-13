import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  analytics: { getCustomMetricFields: vi.fn(), BUILTIN_DIMENSION_LINKS: { 'employee.location': 'location' } },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', async () => {
  const actual = await vi.importActual<typeof import('@koora/analytics')>('@koora/analytics');
  return { ...analytics, accessForRole: actual.accessForRole, visibleFields: actual.visibleFields };
});

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
});

describe('GET /api/metric-fields', () => {
  it('lists the caller organisation’s custom fields and the built-in dimensions', async () => {
    const fields = { 'employee.attr.cost_centre': { label: 'Cost centre', model: 'employee' } };
    analytics.getCustomMetricFields.mockResolvedValue(fields);
    expect(await (await GET()).json()).toEqual({ fields, builtinDimensions: { 'employee.location': 'location' }, canSeeRestricted: false });
    expect(analytics.getCustomMetricFields).toHaveBeenCalledWith('org1');
  });

  it('hides restricted fields from Members and shows them to Admins (F3.6)', async () => {
    const fields = {
      'employee.attr.team': { label: 'Team', model: 'employee' },
      'employee.attr.bonus': { label: 'Bonus', model: 'employee', restricted: true },
    };
    analytics.getCustomMetricFields.mockResolvedValue(fields);
    const member = await (await GET()).json();
    expect(Object.keys(member.fields)).toEqual(['employee.attr.team']);
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
    const admin = await (await GET()).json();
    expect(Object.keys(admin.fields)).toEqual(['employee.attr.team', 'employee.attr.bonus']);
    expect(admin.canSeeRestricted).toBe(true);
  });

  it('refuses a user with no organisation', async () => {
    db.user.findUnique.mockResolvedValue(null);
    expect((await GET()).status).toBeGreaterThanOrEqual(400);
    expect(analytics.getCustomMetricFields).not.toHaveBeenCalled();
  });
});
