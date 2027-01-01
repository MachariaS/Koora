import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireManager, connector, db, audit, recordActivation, importQueueReady, startFirstSync } = vi.hoisted(() => ({
  requireManager: vi.fn(),
  connector: { connect: vi.fn() },
  db: { dataSource: { create: vi.fn() } },
  audit: vi.fn(),
  recordActivation: vi.fn(),
  importQueueReady: vi.fn(),
  startFirstSync: vi.fn(),
}));

vi.mock('@/lib/agent/session', async () => ({ ...(await vi.importActual<object>('@/lib/agent/session')), requireManager }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  bamboohrConnector: connector,
  encryptCredentials: (c: unknown, org: string) => ({ sealed: JSON.stringify(c), org }),
}));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db, recordActivation }));
vi.mock('@/lib/audit', () => ({ audit }));
vi.mock('@/lib/queues', () => ({ importQueueReady, startFirstSync, queueDownResponse: () => NextResponse.json({ error: 'down' }, { status: 503 }) }));

import { POST } from '../route';

const owner = { id: 'u1', organisationId: 'org1', role: 'OWNER' };
const req = (body: unknown) =>
  new NextRequest('http://localhost/api/connectors/bamboohr/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  requireManager.mockResolvedValue(owner);
  importQueueReady.mockResolvedValue(true);
  connector.connect.mockResolvedValue({ success: true, credentials: { subdomain: 'acme', apiKey: 'k' } });
  db.dataSource.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 'ds1', ...data }));
});

describe('POST /api/connectors/bamboohr/connect (F4.4)', () => {
  it('accepts a pasted BambooHR address, seals the key to the organisation and logs the connection', async () => {
    const res = await POST(req({ subdomain: 'https://Acme.bamboohr.com/home', apiKey: ' k ' }));
    expect(await res.json()).toEqual({ dataSourceId: 'ds1' });
    expect(connector.connect).toHaveBeenCalledWith({ subdomain: 'acme', apiKey: 'k' });
    const data = db.dataSource.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ organisationId: 'org1', kind: 'BAMBOOHR', name: 'BambooHR', status: 'ACTIVE' });
    expect(data.credentials.org).toBe('org1');
    expect(audit).toHaveBeenCalledWith(owner, 'source.connect', expect.objectContaining({ id: 'ds1' }), { kind: 'BambooHR' });
  });

  it('starts bringing the data in as it is connected, and saves nothing when that cannot start (F6)', async () => {
    await POST(req({ subdomain: 'acme', apiKey: 'k' }));
    expect(startFirstSync).toHaveBeenCalledExactlyOnceWith('ds1');

    vi.clearAllMocks();
    importQueueReady.mockResolvedValue(false);
    expect((await POST(req({ subdomain: 'acme', apiKey: 'k' }))).status).toBe(503);
    expect([db.dataSource.create, startFirstSync, recordActivation].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it('refuses a bad subdomain or extra fields before calling BambooHR', async () => {
    expect((await POST(req({ subdomain: 'acme/../x', apiKey: 'k' }))).status).toBe(422);
    expect((await POST(req({ subdomain: 'acme', apiKey: 'k', organisationId: 'org2' }))).status).toBe(422);
    expect(connector.connect).not.toHaveBeenCalled();
  });

  it('says so when BambooHR refuses the key, and saves nothing', async () => {
    connector.connect.mockResolvedValue({ success: false, error: 'BambooHR did not accept that subdomain and API key.' });
    const res = await POST(req({ subdomain: 'acme', apiKey: 'bad' }));
    expect(res.status).toBe(400);
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('is for Owners and Admins only', async () => {
    requireManager.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }));
    expect((await POST(req({ subdomain: 'acme', apiKey: 'k' }))).status).toBe(403);
  });
});
