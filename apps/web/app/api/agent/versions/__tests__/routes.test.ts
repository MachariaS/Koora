import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { audit } from '@/lib/audit';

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
    agent: {
      applyVersion: vi.fn(),
      rejectVersion: vi.fn(),
      undoVersion: vi.fn(),
      listVersions: vi.fn(),
      getAutonomy: vi.fn(),
      canApplyAtLevel: (level: string) => level !== 'SUGGEST',
    },
    VersionError,
  };
});

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'clerk_1' }),
}));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@koora/agent', async () => {
  const { canEdit, canManage } = await vi.importActual<typeof import('@koora/agent')>('@koora/agent');
  return { ...agent, VersionError, canEdit, canManage };
});

import { POST as apply } from '../[id]/apply/route';
import { POST as reject } from '../[id]/reject/route';
import { POST as undo } from '../[id]/undo/route';
import { GET as list } from '../route';

const params = { params: Promise.resolve({ id: 'v1' }) };
const req = (url: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({
    id: 'u1',
    organisationId: 'org1',
    role: 'MEMBER',
  });
  agent.getAutonomy.mockResolvedValue({ level: 'ASK_FIRST' });
});

describe('agent version routes', () => {
  it('refuses to apply at the Suggest level', async () => {
    agent.getAutonomy.mockResolvedValue({ level: 'SUGGEST' });
    const res = await apply(req('/api/agent/versions/v1/apply', {}), params);
    expect(res.status).toBe(403);
    expect(agent.applyVersion).not.toHaveBeenCalled();
  });

  it('applies the chosen items for the caller’s organisation', async () => {
    agent.applyVersion.mockResolvedValue({
      version: { id: 'v1', prompt: 'Add a hires chart' },
      layout: { id: 'l1', name: 'Hiring' },
      created: false,
    });
    const res = await apply(
      req('/api/agent/versions/v1/apply', {
        itemIds: ['add:a'],
        layoutId: 'l1',
      }),
      params,
    );
    expect(res.status).toBe(200);
    expect(agent.applyVersion).toHaveBeenCalledWith({
      organisationId: 'org1',
      userId: 'u1',
      versionId: 'v1',
      itemIds: ['add:a'],
      layoutId: 'l1',
      canManage: false,
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1', organisationId: 'org1' }),
      'agent.apply',
      { type: 'dashboard', id: 'l1', label: 'Hiring' },
      { request: 'Add a hires chart', changes: 1 },
    );

    // Owners and Admins may approve metrics and scheduled reports too (F3.6).
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
    await apply(req('/api/agent/versions/v1/apply', { itemIds: ['add:a'], layoutId: 'l1' }), params);
    expect(agent.applyVersion).toHaveBeenLastCalledWith(expect.objectContaining({ canManage: true }));
  });

  it('validates the apply body', async () => {
    const res = await apply(req('/api/agent/versions/v1/apply', { itemIds: [] }), params);
    expect(res.status).toBe(422);
    expect(agent.applyVersion).not.toHaveBeenCalled();
  });

  it('maps version errors to their status', async () => {
    agent.undoVersion.mockRejectedValue(new VersionError('Not found.', 404));
    const res = await undo(req('/api/agent/versions/v1/undo', {}), params);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found.' });

    agent.rejectVersion.mockRejectedValue(new VersionError('This change is already closed.', 409));
    expect((await reject(req('/api/agent/versions/v1/reject', {}), params)).status).toBe(409);
  });

  it('lists history for a dashboard in the caller’s organisation', async () => {
    agent.listVersions.mockResolvedValue([{ id: 'v1' }]);
    const res = await list(req('/api/agent/versions?layoutId=l1'));
    expect(await res.json()).toEqual({ versions: [{ id: 'v1' }] });
    expect(agent.listVersions).toHaveBeenCalledWith('org1', 'l1');
  });

  it('requires an organisation', async () => {
    db.user.findUnique.mockResolvedValue({
      id: 'u1',
      organisationId: null,
      role: 'MEMBER',
    });
    expect((await undo(req('/api/agent/versions/v1/undo', {}), params)).status).toBe(400);
  });
});
