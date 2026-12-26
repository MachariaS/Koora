import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, dataSource: { findMany: vi.fn() }, importRun: { findMany: vi.fn() } },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db }));

import { GET } from '../route';

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ organisationId: 'org1' });
  db.importRun.findMany.mockResolvedValue([]);
});

const plain = { fieldMappings: [], datasetRows: [] };
const shown = { fieldMappings: [], datasetName: null, sheetImport: null };

describe('GET /api/data-sources', () => {
  it('says where each Google Sheets tab of other data stands', async () => {
    const sheet = (id: string, over = {}) => ({ id, kind: 'GOOGLE_SHEETS', ...plain, importRuns: [], ...over });
    db.dataSource.findMany.mockResolvedValue([
      sheet('done', { datasetRows: [{ dataset: { name: 'Visits' } }] }),
      sheet('waiting'),
      sheet('broken'),
      sheet('people', { fieldMappings: [{ confirmedByUser: true }] }),
    ]);
    const run = (dataSourceId: string, status: string, metadata = {}) => ({ id: `run-${dataSourceId}`, dataSourceId, status, metadata });
    db.importRun.findMany.mockResolvedValue([
      run('done', 'FAILED', { datasetTarget: { datasetId: 'd' }, sampleRows: ['private'] }),
      run('waiting', 'MAPPED_PENDING'),
      run('broken', 'FAILED'),
      run('people', 'COMPLETE'),
    ]);
    const body = await (await GET()).json();
    expect(db.importRun.findMany.mock.calls[0][0].where.dataSource).toEqual({ organisationId: 'org1' });
    expect(body.map((s: { sheetImport: unknown; datasetName: unknown }) => [s.sheetImport, s.datasetName])).toEqual([
      [{ importRunId: 'run-done', state: 'dataset' }, 'Visits'],
      [{ importRunId: 'run-waiting', state: 'pending' }, null],
      [{ importRunId: 'run-broken', state: 'failed' }, null],
      [{ importRunId: 'run-people', state: 'people' }, null],
    ]);
    expect(JSON.stringify(body)).not.toContain('private');
  });

  it('lists the organisation’s sources and says when an upload’s file has expired (F3.9)', async () => {
    db.dataSource.findMany.mockResolvedValue([
      { id: 'a', kind: 'CSV', ...plain, importRuns: [{ metadata: { fileKey: 'secret/key.csv', fileDeletedAt: '2026-11-01' } }] },
      { id: 'b', kind: 'CSV', ...plain, importRuns: [{ metadata: { fileKey: 'k.csv' } }] },
      { id: 'c', kind: 'AIRTABLE', ...plain, importRuns: [] },
    ]);

    const body = await (await GET()).json();

    expect(db.dataSource.findMany.mock.calls[0][0].where).toEqual({ organisationId: 'org1' });
    expect(body).toEqual([
      { id: 'a', kind: 'CSV', ...shown, fileExpired: true, rowsFailed: null },
      { id: 'b', kind: 'CSV', ...shown, fileExpired: false, rowsFailed: null },
      { id: 'c', kind: 'AIRTABLE', ...shown, fileExpired: false, rowsFailed: null },
    ]);
  });

  it('counts the rows the last import could not read, only when others went in (K10)', async () => {
    db.dataSource.findMany.mockResolvedValue([
      { id: 'a', kind: 'CSV', ...plain, importRuns: [{ metadata: {}, status: 'COMPLETE', rowsTotal: 10, rowsFailed: 3 }] },
      { id: 'b', kind: 'CSV', ...plain, importRuns: [{ metadata: {}, status: 'COMPLETE', rowsTotal: 10, rowsFailed: 0 }] },
      { id: 'c', kind: 'CSV', ...plain, importRuns: [{ metadata: {}, status: 'FAILED', rowsTotal: 10, rowsFailed: 10 }] },
    ]);
    const body = await (await GET()).json();
    expect(body.map((s: { rowsFailed: unknown }) => s.rowsFailed)).toEqual([{ failed: 3, total: 10 }, null, null]);
  });
});
