import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.fn();
vi.mock('@koora/db', () => ({ prisma: { importRun: { findMany: (args: unknown) => findMany(args) } } }));

import { describeImport, listImports } from '../importHistory';

const run = (over: Record<string, unknown> = {}) =>
  ({
    id: 'r1',
    status: 'COMPLETE',
    rowsProcessed: 10,
    rowsFailed: 0,
    metadata: { fileName: 'people.csv', sampleRows: [{ name: 'Private Person' }] },
    createdAt: new Date('2026-12-19T12:00:00Z'),
    dataSource: { name: 'People', kind: 'CSV' },
    ...over,
  }) as Parameters<typeof describeImport>[0];

describe('import history', () => {
  beforeEach(() => findMany.mockReset());

  it("lists only the organisation's own imports, without sample rows", async () => {
    findMany.mockResolvedValue([run()]);
    const rows = await listImports('org1');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { dataSource: { organisationId: 'org1' } } }));
    expect(rows[0]).toMatchObject({ name: 'people.csv', label: 'Complete', rowsImported: 10, href: '/imports/r1' });
    expect(JSON.stringify(rows)).not.toContain('Private Person');
  });

  it('sends an unconfirmed upload to its column mapping, unless its file is gone', () => {
    expect(describeImport(run({ status: 'MAPPED_PENDING' }))).toMatchObject({ href: '/imports/r1/map', action: 'Map columns' });
    expect(
      describeImport(run({ status: 'MAPPED_PENDING', metadata: { fileDeletedAt: '2026-12-01' } })),
    ).toMatchObject({ label: 'Expired before import', href: '/imports/r1' });
  });

  it('points out failures and names a sync after its source', () => {
    expect(describeImport(run({ rowsFailed: 2 }))).toMatchObject({ label: 'Finished with failed rows', rowsFailed: 2 });
    expect(describeImport(run({ status: 'FAILED' }))).toMatchObject({ label: 'Failed', tone: 'bad' });
    expect(describeImport(run({ metadata: null, dataSource: { name: 'BambooHR', kind: 'BAMBOOHR' } }))).toMatchObject({
      name: 'BambooHR',
      isUpload: false,
    });
  });
});
