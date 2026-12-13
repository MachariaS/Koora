import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  dataSource: { findUnique: vi.fn(), update: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
// The metric registry reads the shared dimension list (F3.3) when it loads.
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/connectors', () => ({
  isSyncableKind: (k: string) => ['GREENHOUSE', 'GOOGLE_SHEETS', 'AIRTABLE'].includes(k),
  nextSyncTime: (s: { frequency: string }) => (s.frequency === 'MANUAL' ? null : new Date('2026-05-14T02:00:00Z')),
}));

import { PUT } from '../route';

const params = { params: Promise.resolve({ id: 'ds1' }) };
const put = (body: unknown) =>
  new NextRequest('http://localhost/api/data-sources/ds1/schedule', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.dataSource.findUnique.mockResolvedValue({ organisationId: 'org1', kind: 'AIRTABLE' });
  db.dataSource.update.mockImplementation(async ({ data }: { data: object }) => ({ id: 'ds1', ...data }));
});

describe('PUT /api/data-sources/[id]/schedule', () => {
  it('saves the schedule and the next sync time', async () => {
    const res = await PUT(put({ frequency: 'DAILY', hour: 2 }), params);
    expect(res.status).toBe(200);
    expect(db.dataSource.update.mock.calls[0]![0].data).toMatchObject({
      syncFrequency: 'DAILY',
      syncHour: 2,
      nextSyncAt: new Date('2026-05-14T02:00:00Z'),
    });
  });

  it('clears the next sync when set back to manual', async () => {
    await PUT(put({ frequency: 'MANUAL' }), params);
    expect(db.dataSource.update.mock.calls[0]![0].data).toMatchObject({ syncFrequency: 'MANUAL', nextSyncAt: null });
  });

  it('refuses another organisation’s source', async () => {
    db.dataSource.findUnique.mockResolvedValue({ organisationId: 'org2', kind: 'AIRTABLE' });
    expect((await PUT(put({ frequency: 'DAILY' }), params)).status).toBe(404);
    expect(db.dataSource.update).not.toHaveBeenCalled();
  });

  it('refuses a schedule for file uploads and bad input', async () => {
    db.dataSource.findUnique.mockResolvedValue({ organisationId: 'org1', kind: 'CSV' });
    expect((await PUT(put({ frequency: 'WEEKLY' }), params)).status).toBe(400);
    expect((await PUT(put({ frequency: 'HOURLY' }), params)).status).toBe(422);
  });
});

describe('schedule roles (F3.6)', () => {
  it('refuses Members', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await PUT(put({ frequency: 'DAILY', hour: 2 }), params)).status).toBe(403);
  });
});
