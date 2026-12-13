import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, dataSource: { findMany: vi.fn() } },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ organisationId: 'org1' });
});

describe('GET /api/data-sources', () => {
  it('lists the organisation’s sources and says when an upload’s file has expired (F3.9)', async () => {
    db.dataSource.findMany.mockResolvedValue([
      { id: 'a', kind: 'CSV', importRuns: [{ metadata: { fileKey: 'secret/key.csv', fileDeletedAt: '2026-11-01' } }] },
      { id: 'b', kind: 'CSV', importRuns: [{ metadata: { fileKey: 'k.csv' } }] },
      { id: 'c', kind: 'AIRTABLE', importRuns: [] },
    ]);

    const body = await (await GET()).json();

    expect(db.dataSource.findMany.mock.calls[0][0].where).toEqual({ organisationId: 'org1' });
    expect(body).toEqual([
      { id: 'a', kind: 'CSV', fileExpired: true },
      { id: 'b', kind: 'CSV', fileExpired: false },
      { id: 'c', kind: 'AIRTABLE', fileExpired: false },
    ]);
  });
});
