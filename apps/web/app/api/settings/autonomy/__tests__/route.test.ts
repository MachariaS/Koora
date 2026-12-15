import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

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
      getAutonomy: vi.fn(),
      updateAutonomy: vi.fn(),
      listTasks: vi.fn(),
      createTask: vi.fn(),
      updateTask: vi.fn(),
      deleteTask: vi.fn(),
    },
    VersionError,
  };
});

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@koora/agent', async () => {
  const level = z.enum(['SUGGEST', 'ASK_FIRST', 'AUTO_WITH_UNDO', 'SCHEDULED']);
  const taskInputSchema = z
    .object({ layoutId: z.string().min(1), prompt: z.string().min(1), cadence: z.enum(['DAILY', 'WEEKLY']) })
    .strict();
  const { canEdit, canManage } = await vi.importActual<typeof import('@koora/agent')>('@koora/agent');
  return {
    ...agent,
    VersionError,
    canEdit,
    canManage,
    autonomyUpdateSchema: z.object({ userLevel: level.nullable().optional(), orgMax: level.optional() }).strict(),
    taskInputSchema,
    taskUpdateSchema: taskInputSchema.omit({ layoutId: true }).partial().strict(),
  };
});

import { GET, PATCH } from '../route';
import { POST as createTaskRoute } from '../../../agent/tasks/route';
import { DELETE as deleteTaskRoute } from '../../../agent/tasks/[id]/route';

const json = (url: string, method: string, body?: unknown) =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
  agent.getAutonomy.mockResolvedValue({
    level: 'ASK_FIRST',
    userLevel: null,
    orgDefault: 'ASK_FIRST',
    orgMax: 'SCHEDULED',
  });
});

describe('autonomy settings routes', () => {
  it('returns the caller’s settings and whether they may change the organisation’s', async () => {
    const res = await GET();
    expect(await res.json()).toMatchObject({ level: 'ASK_FIRST', canManageOrg: false });
    expect(agent.getAutonomy).toHaveBeenCalledWith('org1', 'u1');
  });

  it('rejects unknown levels and fields before touching the database', async () => {
    expect((await PATCH(json('/api/settings/autonomy', 'PATCH', { userLevel: 'GOD_MODE' }))).status).toBe(422);
    expect((await PATCH(json('/api/settings/autonomy', 'PATCH', { organisationId: 'org2' }))).status).toBe(422);
    expect(agent.updateAutonomy).not.toHaveBeenCalled();
  });

  it('passes the caller’s organisation and role, and maps refusals', async () => {
    agent.updateAutonomy.mockRejectedValue(new VersionError('Only owners and admins…', 403));
    const res = await PATCH(json('/api/settings/autonomy', 'PATCH', { orgMax: 'SUGGEST' }));
    expect(res.status).toBe(403);
    expect(agent.updateAutonomy).toHaveBeenCalledWith(
      { organisationId: 'org1', userId: 'u1', role: 'MEMBER' },
      { orgMax: 'SUGGEST' },
    );
  });

  it('creates and deletes tasks only as the caller', async () => {
    agent.createTask.mockResolvedValue({ id: 't1' });
    const created = await createTaskRoute(
      json('/api/agent/tasks', 'POST', { layoutId: 'l1', prompt: 'Audit', cadence: 'WEEKLY' }),
    );
    expect(created.status).toBe(201);
    expect(agent.createTask.mock.calls[0][0]).toEqual({ organisationId: 'org1', userId: 'u1' });

    agent.deleteTask.mockRejectedValue(new VersionError('Not found.', 404));
    const res = await deleteTaskRoute(json('/api/agent/tasks/t9', 'DELETE'), { params: Promise.resolve({ id: 't9' }) });
    expect(res.status).toBe(404);
  });
});
