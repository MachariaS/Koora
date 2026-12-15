import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dashboardLayout: { findUnique: vi.fn() },
    shareLink: { findMany: vi.fn(), create: vi.fn() },
    featureFlag: { findUnique: vi.fn() },
  },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));

import { GET, POST } from '../route';
import { hashShareToken, verifySharePassword } from '@/lib/shares';

const FILTERS = { preset: '90d', from: '2026-09-14', to: '2026-12-13', departments: [], months: 3 };
const ctx = { params: Promise.resolve({ id: 'lay1' }) };

const post = (body: unknown) =>
  new NextRequest('https://koorahr.me/api/dashboard/layouts/lay1/shares', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.featureFlag.findUnique.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  db.dashboardLayout.findUnique.mockResolvedValue({ id: 'lay1', organisationId: 'org1' });
  db.shareLink.findMany.mockResolvedValue([]);
  db.shareLink.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'sh1',
    revokedAt: null,
    failedUnlocks: 0,
    viewCount: 0,
    lastViewedAt: null,
    createdAt: new Date(),
    createdBy: { name: 'Ada', email: 'ada@example.com' },
    ...data,
  }));
});

describe('POST /api/dashboard/layouts/[id]/shares (F4.3)', () => {
  it('creates a link, storing only the token’s hash and the password’s hash', async () => {
    const res = await POST(post({ expiresInDays: 7, password: 'correct horse', filters: FILTERS }), ctx);
    expect(res.status).toBe(201);
    const json = await res.json();
    const token = (json.url as string).match(/^https:\/\/koorahr\.me\/share\/([A-Za-z0-9_-]{43})$/)?.[1];
    expect(token).toBeDefined();

    const data = db.shareLink.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ organisationId: 'org1', layoutId: 'lay1', createdByUserId: 'u1', filters: FILTERS });
    expect(data.tokenHash).toBe(hashShareToken(token!));
    expect(JSON.stringify(data)).not.toContain(token);
    expect(JSON.stringify(data)).not.toContain('correct horse');
    expect(await verifySharePassword('correct horse', data.passwordHash)).toBe(true);
    const days = (data.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);

    expect(json.share).toMatchObject({ id: 'sh1', hasPassword: true, status: 'active', createdBy: 'Ada' });
    expect(JSON.stringify(json.share)).not.toContain('scrypt');
  });

  it('creates a link without a password', async () => {
    const res = await POST(post({ expiresInDays: 1, filters: FILTERS }), ctx);
    expect(res.status).toBe(201);
    expect(db.shareLink.create.mock.calls[0][0].data.passwordHash).toBeNull();
  });

  it('refuses when share links are turned off for the organisation (O5)', async () => {
    db.featureFlag.findUnique.mockResolvedValue({ enabled: false });
    const res = await POST(post({ expiresInDays: 7, filters: FILTERS }), ctx);
    expect(res.status).toBe(403);
    expect(db.shareLink.create).not.toHaveBeenCalled();
  });

  it('refuses a Member', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await POST(post({ expiresInDays: 7, filters: FILTERS }), ctx)).status).toBe(403);
    expect(db.shareLink.create).not.toHaveBeenCalled();
  });

  it('refuses another organisation’s dashboard', async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({ id: 'lay1', organisationId: 'org2' });
    expect((await POST(post({ expiresInDays: 7, filters: FILTERS }), ctx)).status).toBe(404);
    expect(db.shareLink.create).not.toHaveBeenCalled();
  });

  it.each([
    ['an expiry not offered', { expiresInDays: 365, filters: FILTERS }],
    ['a short password', { expiresInDays: 7, password: 'short', filters: FILTERS }],
    ['bad filters', { expiresInDays: 7, filters: { ...FILTERS, from: 'soon' } }],
    ['an unknown key', { expiresInDays: 7, filters: FILTERS, widgets: [] }],
  ])('refuses %s', async (_label, body) => {
    expect((await POST(post(body), ctx)).status).toBe(422);
    expect(db.shareLink.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/dashboard/layouts/[id]/shares', () => {
  it('lists the dashboard’s links in the caller’s organisation', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), ctx);
    expect(res.status).toBe(200);
    expect(db.shareLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { layoutId: 'lay1', organisationId: 'org1' } }),
    );
  });

  it('refuses another organisation’s dashboard and a Member', async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({ id: 'lay1', organisationId: 'org2' });
    expect((await GET(new NextRequest('http://localhost/x'), ctx)).status).toBe(404);
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await GET(new NextRequest('http://localhost/x'), ctx)).status).toBe(403);
    expect(db.shareLink.findMany).not.toHaveBeenCalled();
  });
});
