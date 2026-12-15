import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audit } from '@/lib/audit';

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    shareLink: { findUnique: vi.fn(), update: vi.fn() },
  },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));

import { PATCH } from '../route';

const ctx = { params: Promise.resolve({ id: 'sh1' }) };
const patch = (body: unknown) =>
  new NextRequest('http://localhost/api/dashboard/shares/sh1', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.shareLink.findUnique.mockResolvedValue({ organisationId: 'org1', layout: { name: 'Hiring' } });
  db.shareLink.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'sh1',
    layoutId: 'lay1',
    passwordHash: null,
    filters: {},
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    failedUnlocks: 0,
    viewCount: 0,
    lastViewedAt: null,
    createdAt: new Date(),
    createdBy: null,
    ...data,
  }));
});

describe('PATCH /api/dashboard/shares/[id] (F4.3)', () => {
  it('turns a link off, and back on (the undo), clearing a password lock', async () => {
    const off = await PATCH(patch({ revoked: true }), ctx);
    expect(off.status).toBe(200);
    expect((await off.json()).share.status).toBe('revoked');
    expect(db.shareLink.update.mock.calls[0][0].data.revokedAt).toBeInstanceOf(Date);

    const on = await PATCH(patch({ revoked: false }), ctx);
    expect((await on.json()).share.status).toBe('active');
    expect(db.shareLink.update.mock.calls[1][0].data).toEqual({ revokedAt: null, failedUnlocks: 0 });
    expect(vi.mocked(audit).mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      ['share.update', { type: 'share', id: 'sh1', label: 'Hiring' }, { change: 'turned off' }],
      ['share.update', { type: 'share', id: 'sh1', label: 'Hiring' }, { change: 'restored' }],
    ]);
  });

  it('refuses another organisation’s link', async () => {
    db.shareLink.findUnique.mockResolvedValue({ organisationId: 'org2' });
    expect((await PATCH(patch({ revoked: true }), ctx)).status).toBe(404);
    expect(db.shareLink.update).not.toHaveBeenCalled();
  });

  it('refuses a Member and a bad body', async () => {
    expect((await PATCH(patch({ revoked: 'yes' }), ctx)).status).toBe(422);
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await PATCH(patch({ revoked: true }), ctx)).status).toBe(403);
    expect(db.shareLink.update).not.toHaveBeenCalled();
  });
});
