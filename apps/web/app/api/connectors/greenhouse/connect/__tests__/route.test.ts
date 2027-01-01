import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireManager, connector, db, importQueueReady, startFirstSync, recordActivation } = vi.hoisted(() => ({
  requireManager: vi.fn(),
  connector: { connect: vi.fn() },
  db: { user: { findUnique: vi.fn() }, dataSource: { create: vi.fn() } },
  importQueueReady: vi.fn(),
  startFirstSync: vi.fn(),
  recordActivation: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@/lib/agent/session', async () => ({ ...(await vi.importActual<object>('@/lib/agent/session')), requireManager }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  greenhouseConnector: connector,
  encryptCredentials: (_c: unknown, org: string) => ({ sealed: true, org }),
}));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db, recordActivation }));
vi.mock('@/lib/queues', () => ({ importQueueReady, startFirstSync, queueDownResponse: () => NextResponse.json({ error: 'down' }, { status: 503 }) }));

import { POST } from '../route';

const connect = (body: unknown = { apiKey: 'k' }) =>
  POST(new NextRequest('http://localhost/api/connectors/greenhouse/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  requireManager.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.user.findUnique.mockResolvedValue({ organisationId: 'org1' });
  db.dataSource.create.mockResolvedValue({ id: 'ds1', name: 'Greenhouse' });
  connector.connect.mockResolvedValue({ success: true, credentials: { apiKey: 'k' } });
  importQueueReady.mockResolvedValue(true);
});

describe('POST /api/connectors/greenhouse/connect', () => {
  it('seals the key to the organisation and starts bringing the data in (F6)', async () => {
    expect(await (await connect()).json()).toEqual({ dataSourceId: 'ds1' });
    expect(db.dataSource.create.mock.calls[0]![0].data).toMatchObject({ organisationId: 'org1', kind: 'GREENHOUSE', status: 'ACTIVE', credentials: { sealed: true, org: 'org1' } });
    expect(startFirstSync).toHaveBeenCalledExactlyOnceWith('ds1');
  });

  it('saves nothing when the key is refused or the first read cannot start', async () => {
    connector.connect.mockResolvedValueOnce({ success: false, error: 'Invalid API key.' });
    expect((await connect()).status).toBe(400);
    importQueueReady.mockResolvedValueOnce(false);
    expect((await connect()).status).toBe(503);
    expect([db.dataSource.create, startFirstSync, recordActivation].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });
});
