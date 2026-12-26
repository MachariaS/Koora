import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, audit } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, dataSource: { create: vi.fn() } },
  audit: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db, recordActivation: vi.fn() }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {}, TeamError: class extends Error {}, canEdit: () => true }));
vi.mock('@/lib/audit', () => ({ audit }));

import { hashPushKey } from '@koora/connectors';
import { POST } from '../route';

const call = (b: unknown) =>
  POST(new NextRequest('http://localhost/api/connectors/push-api/connect', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.dataSource.create.mockResolvedValue({ id: 'ds1' });
});

describe('POST /api/connectors/push-api/connect', () => {
  it('returns the address and key once, and keeps only the key’s hash', async () => {
    const res = await call({ name: 'Payroll export' });
    expect(res.status).toBe(200);
    const { url, key, dataSourceId } = await res.json();
    expect(dataSourceId).toBe('ds1');
    expect(url).toMatch(/\/api\/public\/push\/ds1$/);
    const { data } = db.dataSource.create.mock.calls[0]![0];
    expect(data).toMatchObject({ organisationId: 'org1', name: 'Payroll export', kind: 'PUSH_API', status: 'PENDING' });
    expect(data.credentials).toEqual({ keyHash: hashPushKey(key), keyHint: key.slice(-4) });
    expect(JSON.stringify(data)).not.toContain(key);
    expect(JSON.stringify(audit.mock.calls)).not.toContain(key);
  });

  it('needs a name', async () => {
    expect((await call({ name: '  ' })).status).toBe(422);
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });
});
