import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { SyncResult } from '@koora/connectors';

const sync = vi.hoisted(() => ({ impl: async (): Promise<SyncResult> => ({ rowsSynced: 0, rowsFailed: 0, errors: [] }) }));
vi.mock('../../lib/resolveConnector.js', () => ({
  resolveConnector: () => ({ sync: () => sync.impl() }),
}));

import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { connectorSyncProcessor } from '../connectorSync';
import { asJob } from './fixtures';

describe.skipIf(!hasTestDatabase)('connectorSync', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function syncWith(result: () => Promise<SyncResult>) {
    const org = await createTestOrg(prisma, 'Sync test');
    orgIds.push(org.id);
    const ds = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'Airtable', kind: 'AIRTABLE', status: 'ACTIVE' } });
    sync.impl = result;
    const outcome = connectorSyncProcessor(asJob({ dataSourceId: ds.id }));
    return { ds, outcome };
  }

  const stateOf = async (dataSourceId: string) => ({
    source: await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSourceId } }),
    runs: await prisma.importRun.findMany({ where: { dataSourceId } }),
  });

  it('records a successful sync, partial failures included', async () => {
    const { ds, outcome } = await syncWith(async () => ({ rowsSynced: 8, rowsFailed: 2, errors: ['Row 3: missing fullName — skipped', 'Row 9: bad'] }));
    await outcome;

    const { source, runs } = await stateOf(ds.id);
    expect(source.status).toBe('ACTIVE');
    expect(source.lastSyncedAt).not.toBeNull();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'COMPLETE', rowsTotal: 10, rowsProcessed: 8, rowsFailed: 2 });
    expect(runs[0]!.errorLog).toHaveLength(2);
    expect(runs[0]!.startedAt).not.toBeNull();
  });

  it('fails the run and flags the source when mappings are not confirmed', async () => {
    const { ds, outcome } = await syncWith(async () => ({ rowsSynced: 0, rowsFailed: 0, errors: ['No confirmed column mappings found. Please…'] }));
    await outcome;

    const { source, runs } = await stateOf(ds.id);
    expect(source.status).toBe('ERROR');
    expect(runs[0]).toMatchObject({ status: 'FAILED', rowsTotal: 0 });
  });

  it('records a thrown error and rethrows it so the queue can retry', async () => {
    const { ds, outcome } = await syncWith(async () => { throw new Error('Greenhouse API error 500'); });
    await expect(outcome).rejects.toThrow('Greenhouse API error 500');

    const { source, runs } = await stateOf(ds.id);
    expect(source.status).toBe('ERROR');
    expect(runs[0]).toMatchObject({ status: 'FAILED', errorLog: ['Greenhouse API error 500'] });
    expect(source).toMatchObject({ lastSyncError: 'Greenhouse API error 500', syncFailureCount: 1 });
  });

  it('counts a sync that could not read anything as a failure', async () => {
    const { ds, outcome } = await syncWith(async () => ({ rowsSynced: 0, rowsFailed: 0, errors: ['Failed to fetch records: Airtable API error 404: gone'] }));
    await expect(outcome).rejects.toThrow('404');

    const { source, runs } = await stateOf(ds.id);
    expect(source).toMatchObject({ status: 'ERROR', lastSyncedAt: null, syncFailureCount: 1 });
    expect(runs[0]).toMatchObject({ status: 'FAILED' });
  });

  it('does not mind an empty table', async () => {
    const { ds, outcome } = await syncWith(async () => ({ rowsSynced: 0, rowsFailed: 0, errors: [] }));
    await outcome;
    expect((await stateOf(ds.id)).source.status).toBe('ACTIVE');
  });

  it('does not count a failure that will be retried', async () => {
    const org = await createTestOrg(prisma, 'Sync retry');
    orgIds.push(org.id);
    const ds = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'Sheet', kind: 'GOOGLE_SHEETS', status: 'ACTIVE' } });
    sync.impl = async () => { throw new Error('timeout'); };
    const job = { data: { dataSourceId: ds.id }, attemptsMade: 0, opts: { attempts: 3 } } as unknown as Job<{ dataSourceId: string }>;
    await expect(connectorSyncProcessor(job)).rejects.toThrow('timeout');
    const { source } = await stateOf(ds.id);
    expect(source).toMatchObject({ lastSyncError: 'timeout', syncFailureCount: 0 });
  });

  it('clears the failure record after a successful sync', async () => {
    const { ds, outcome } = await syncWith(async () => { throw new Error('down'); });
    await expect(outcome).rejects.toThrow();
    sync.impl = async () => ({ rowsSynced: 1, rowsFailed: 0, errors: [] });
    await connectorSyncProcessor(asJob({ dataSourceId: ds.id }));
    const { source } = await stateOf(ds.id);
    expect(source).toMatchObject({ status: 'ACTIVE', lastSyncError: null, syncFailureCount: 0 });
    expect(source.lastSyncAttemptAt).not.toBeNull();
  });

  it('throws for an unknown data source', async () => {
    await expect(connectorSyncProcessor(asJob({ dataSourceId: 'missing' }))).rejects.toThrow('DataSource missing not found');
  });
});
