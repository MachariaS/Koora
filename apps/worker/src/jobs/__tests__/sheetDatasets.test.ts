import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Cells = Record<string, string | number | boolean | null>;
const sheet = vi.hoisted(() => ({ rows: [] as Record<string, string | number | boolean | null>[], raw: [] as boolean[] }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  readSourceRows: vi.fn(async (_source: unknown, raw: boolean) => {
    sheet.raw.push(raw);
    return { columns: Object.keys(sheet.rows[0] ?? {}), rows: structuredClone(sheet.rows) };
  }),
}));
vi.mock('../../lib/ai/columnMapper.js', () => ({ suggestColumnMappings: vi.fn(async () => []) }));
vi.mock('../../lib/ai/datasetAdvisor.js', () => ({ adviseDataset: vi.fn(async () => null) }));

import { prisma, type DatasetDraft } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { connectorSyncProcessor } from '../connectorSync';
import { parseImportProcessor } from '../parseImport';
import { processImportProcessor } from '../processImport';
import { asJob } from './fixtures';

const visits = (...rows: [string, string, number][]): Cells[] => rows.map(([Month, Clinic, Visits]) => ({ Month, Clinic, Visits }));

describe.skipIf(!hasTestDatabase).each(['GOOGLE_SHEETS', 'AIRTABLE'] as const)('a table of other data from %s', { timeout: 20_000 }, (kind) => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });
  beforeEach(() => {
    sheet.rows = visits(['2026-01', 'Karen', 80], ['2026-01', 'Westlands', 120], ['2026-02', 'Karen', 95]);
    sheet.raw = [];
  });

  /** Reads the tab, maps every column to a new dataset and imports it. */
  async function connect() {
    const org = await createTestOrg(prisma, 'Sheet dataset');
    orgIds.push(org.id);
    const ds = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'Visits', kind } });
    const run = await prisma.importRun.create({ data: { dataSourceId: ds.id, status: 'QUEUED', metadata: { fileName: 'Visits', sheet: true } } });
    await parseImportProcessor(asJob({ importRunId: run.id, organisationId: org.id }));
    const parsed = await prisma.importRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(parsed).toMatchObject({ status: 'MAPPED_PENDING', rowsTotal: 3 });
    const draft = (parsed.metadata as unknown as { datasetDraft: DatasetDraft }).datasetDraft;
    const dataset = await prisma.dataset.create({ data: { organisationId: org.id, key: 'ds_visits', name: 'Visits' } });
    const target = { datasetId: dataset.id, columns: draft.columns.map(({ sourceField, key, label, type }) => ({ sourceField, key, label, type })) };
    await prisma.importRun.update({
      where: { id: run.id },
      data: { metadata: JSON.parse(JSON.stringify({ ...(parsed.metadata as object), datasetTarget: target })) },
    });
    await processImportProcessor(asJob({ importRunId: run.id }));
    return { org, ds, dataset };
  }

  const counts = async (datasetId: string) =>
    (await prisma.datasetRow.findMany({ where: { datasetId } })).map((r) => (r.attributes as { visits: number }).visits).sort((a, b) => a - b);

  it('imports, and replaces its own rows on a sync without touching others in the dataset', async () => {
    const { org, ds, dataset } = await connect();
    expect(await counts(dataset.id)).toEqual([80, 95, 120]);
    expect(sheet.raw).toEqual([true, true]);
    const other = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'Upload', kind: 'CSV' } });
    await prisma.datasetRow.create({ data: { organisationId: org.id, datasetId: dataset.id, dataSourceId: other.id, attributes: { visits: 1 } } });

    sheet.rows = visits(['2026-01', 'Karen', 81], ['2026-03', 'Karen', 99]);
    await connectorSyncProcessor(asJob({ dataSourceId: ds.id }));
    expect(await counts(dataset.id)).toEqual([1, 81, 99]);
    expect(await prisma.employee.count({ where: { organisationId: org.id } })).toBe(0);
    expect(await prisma.dataSource.findUniqueOrThrow({ where: { id: ds.id } })).toMatchObject({ status: 'ACTIVE', lastSyncError: null });

    // The sync's own run does not hide the mapping from the next one.
    sheet.rows = visits(['2026-04', 'Karen', 7]);
    await connectorSyncProcessor(asJob({ dataSourceId: ds.id }));
    expect(await counts(dataset.id)).toEqual([1, 7]);
  });

  it('keeps the choice of other data for a table that has names and emails', async () => {
    const org = await createTestOrg(prisma, 'Sheet choice');
    orgIds.push(org.id);
    sheet.rows = [{ 'Candidate ID': 'CAN-1', 'Full Name': 'Amina Otieno', Email: 'amina@example.com' }];
    const ds = await prisma.dataSource.create({ data: { organisationId: org.id, name: 'Candidates', kind } });
    const run = await prisma.importRun.create({ data: { dataSourceId: ds.id, status: 'QUEUED', metadata: { fileName: 'Candidates', sheet: true } } });
    await parseImportProcessor(asJob({ importRunId: run.id, organisationId: org.id }));
    const parsed = await prisma.importRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(parsed.metadata).toMatchObject({ suggestedTarget: 'dataset' });
  });

  it('does not double the rows when two syncs run at once', async () => {
    const { ds, dataset } = await connect();
    await Promise.all([1, 2, 3].map(() => connectorSyncProcessor(asJob({ dataSourceId: ds.id }))));
    expect(await counts(dataset.id)).toEqual([80, 95, 120]);
  });

  it('keeps the rows it has when the sheet is empty or has lost a column', async () => {
    const { ds, dataset } = await connect();
    for (const [rows, reason] of [
      [[], 'no rows'],
      [[{ Month: '2026-01', Clinic: 'Karen' }], 'no longer has a column called "Visits"'],
      [[{ Month: null, Clinic: null, Visits: null, Other: 'x' }], 'columns are empty'],
    ] as [Cells[], string][]) {
      sheet.rows = rows;
      await connectorSyncProcessor(asJob({ dataSourceId: ds.id }));
      expect(await counts(dataset.id)).toEqual([80, 95, 120]);
      const source = await prisma.dataSource.findUniqueOrThrow({ where: { id: ds.id } });
      expect(source.status).toBe('ERROR');
      expect(source.lastSyncError).toContain(reason);
    }
    expect(await prisma.importRun.count({ where: { dataSourceId: ds.id, status: 'FAILED' } })).toBe(3);
  });
});
