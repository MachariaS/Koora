import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, switchOrganisation } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  switchOrganisation: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
  switchOrganisation,
}));

import { POST } from '../route';

const post = (body: unknown) =>
  new NextRequest('http://localhost/api/workspaces/switch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
});

describe('POST /api/workspaces/switch (F4.2)', () => {
  it('switches to an organisation the caller belongs to, and returns the one to undo to', async () => {
    switchOrganisation.mockResolvedValue('MEMBER');
    const res = await POST(post({ organisationId: 'org2' }));
    expect(await res.json()).toEqual({ organisationId: 'org2', role: 'MEMBER', previousOrganisationId: 'org1' });
    expect(switchOrganisation).toHaveBeenCalledWith(db, 'u1', 'org2');
  });

  it('refuses one they do not belong to, and a bad body', async () => {
    switchOrganisation.mockResolvedValue(null);
    expect((await POST(post({ organisationId: 'org9' }))).status).toBe(404);
    expect((await POST(post({ organisationId: 'org2', role: 'OWNER' }))).status).toBe(422);
    expect((await POST(post({}))).status).toBe(422);
  });
});
