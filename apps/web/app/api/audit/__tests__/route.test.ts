import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, listAuditEvents } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  listAuditEvents: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => {
  const { AUDIT_CATEGORIES } = await vi.importActual<typeof import('@koora/db/src/audit')>('@koora/db/src/audit');
  return {
    ...(await vi.importActual<object>('@koora/db/src/dimensions')),
    prisma: db,
    listAuditEvents,
    AUDIT_CATEGORIES,
  };
});

import { GET } from '../route';

const get = (query = '') => GET(new NextRequest(`http://localhost/api/audit${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  listAuditEvents.mockResolvedValue({ entries: [], nextCursor: null });
});

describe('GET /api/audit (F4.5)', () => {
  it('lists the caller’s own organisation only', async () => {
    const res = await get('?category=export&from=2026-12-01&to=2026-12-15&cursor=abc');
    expect(res.status).toBe(200);
    expect(listAuditEvents).toHaveBeenCalledWith(db, 'org1', {
      category: 'export',
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2026-12-16T00:00:00Z'),
      cursor: 'abc',
      limit: undefined,
    });
    expect((await res.json()).categories.export).toBe('Exports');
  });

  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await get()).status).toBe(403);
    expect(listAuditEvents).not.toHaveBeenCalled();
  });

  it('refuses a bad filter', async () => {
    expect((await get('?category=secrets')).status).toBe(400);
    expect((await get('?from=yesterday')).status).toBe(400);
    expect((await get('?limit=1000')).status).toBe(400);
    expect(listAuditEvents).not.toHaveBeenCalled();
  });

  it('ignores empty filters', async () => {
    expect((await get('?category=&from=&to=')).status).toBe(200);
  });
});
