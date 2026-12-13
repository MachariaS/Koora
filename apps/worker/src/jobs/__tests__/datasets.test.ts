import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, Buffer>());
vi.mock('@koora/storage', () => ({
  readImportFile: vi.fn(async (key: string) => {
    const file = files.get(key);
    if (!file) throw new Error(`No test file ${key}`);
    return file;
  }),
}));
vi.mock('../../lib/ai/columnMapper.js', () => ({ suggestColumnMappings: vi.fn() }));
vi.mock('../../lib/ai/datasetAdvisor.js', () => ({ adviseDataset: vi.fn() }));

import { prisma, type DatasetDraft, type DatasetTarget } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { describeMetricSource, executeMetric, getCustomMetricFields } from '@koora/analytics';
import { suggestColumnMappings } from '../../lib/ai/columnMapper.js';
import { adviseDataset } from '../../lib/ai/datasetAdvisor.js';
import { parseImportProcessor } from '../parseImport';
import { processImportProcessor } from '../processImport';
import { asJob, createImport, reimport } from './fixtures';

const mockMapper = vi.mocked(suggestColumnMappings);
const mockAdvisor = vi.mocked(adviseDataset);
const csv = (text: string) => Buffer.from(text.trim() + '\n', 'utf-8');

const VISITS = csv(`
Month,Clinic,Visits,Diagnosis
2026-03,Westlands,130,flu
2026-01,Westlands,120,flu
2026-02,Karen,95,cold
2026-01,Karen,80,flu
,,,
`);

type Meta = { suggestedTarget?: string; datasetDraft?: DatasetDraft };

/** What the dataset route does: create the dataset and save the target on the run. */
async function chooseDataset(organisationId: string, importRunId: string, key = 'ds_clinic_visits') {
  const run = await prisma.importRun.findUniqueOrThrow({ where: { id: importRunId } });
  const draft = (run.metadata as Meta).datasetDraft!;
  const columns = draft.columns.filter((c) => !c.sensitiveCategory);
  const dataset =
    (await prisma.dataset.findFirst({ where: { organisationId, key } })) ??
    (await prisma.dataset.create({
      data: { organisationId, key, name: draft.name, timeColumn: columns.find((c) => c.sourceField === draft.timeColumn)?.key ?? null, grain: draft.grain },
    }));
  const datasetTarget: DatasetTarget = { datasetId: dataset.id, columns: columns.map(({ sourceField, key: k, label, type }) => ({ sourceField, key: k, label, type })) };
  await prisma.importRun.update({ where: { id: importRunId }, data: { metadata: { ...(run.metadata as object), datasetTarget: JSON.parse(JSON.stringify(datasetTarget)) } } });
  return dataset;
}

describe.skipIf(!hasTestDatabase)('custom datasets from an import (F3.2)', { timeout: 20_000 }, () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });
  beforeEach(() => {
    mockMapper.mockReset().mockResolvedValue([]);
    mockAdvisor.mockReset().mockResolvedValue(null);
  });

  async function parse(fileKey: string, contents: Buffer) {
    files.set(fileKey, contents);
    const created = await createImport(fileKey);
    orgIds.push(created.organisationId);
    await parseImportProcessor(asJob({ importRunId: created.importRun.id, fileKey, organisationId: created.organisationId }));
    return created;
  }

  it('suggests a dataset for visits by clinic by month, imports it and charts it', async () => {
    mockAdvisor.mockResolvedValue({
      name: 'Clinic visits',
      description: 'Monthly patient visits per clinic.',
      timeColumn: 'Month',
      grain: 'month',
      columns: [{ sourceField: 'Visits', label: 'Patient visits', type: 'number' }],
    });
    const { organisationId, dataSource, importRun } = await parse('clinic_visits.csv', VISITS);

    // The AI never sees the health column.
    expect(mockAdvisor.mock.calls[0]![0].columns.map((c) => c.name)).toEqual(['Month', 'Clinic', 'Visits']);
    const meta = (await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).metadata as Meta;
    expect(meta.suggestedTarget).toBe('dataset');
    expect(meta.datasetDraft).toMatchObject({ name: 'Clinic visits', timeColumn: 'Month', grain: 'month', aiSuggested: true });

    const dataset = await chooseDataset(organisationId, importRun.id);
    await processImportProcessor(asJob({ importRunId: importRun.id }));

    const run = await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } });
    expect(run).toMatchObject({ status: 'COMPLETE', rowsProcessed: 4 });
    const rows = await prisma.datasetRow.findMany({ where: { datasetId: dataset.id } });
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.dataSourceId === dataSource.id && r.importRunId === importRun.id)).toBe(true);
    expect(rows.some((r) => 'diagnosis' in (r.attributes as object))).toBe(false);
    expect(await prisma.employee.count({ where: { organisationId } })).toBe(0);

    const fields = await getCustomMetricFields(organisationId);
    expect(fields['ds_clinic_visits.count']).toMatchObject({ label: 'Clinic visits rows', modelLabel: 'Clinic visits' });
    expect(fields['ds_clinic_visits.attr.visits']).toMatchObject({ label: 'Patient visits', type: 'number' });
    expect(fields['ds_clinic_visits.attr.month']).toMatchObject({ groupable: true, grain: 'month' });

    const byMonth = await executeMetric(organisationId, { field: 'ds_clinic_visits.attr.visits', aggregation: 'sum', groupBy: 'ds_clinic_visits.attr.month' });
    expect(byMonth).toMatchObject({
      value: 425,
      breakdownKind: 'time',
      breakdown: [
        { label: '2026-01', value: 200 },
        { label: '2026-02', value: 95 },
        { label: '2026-03', value: 130 },
      ],
    });
    const byClinic = await executeMetric(organisationId, { field: 'ds_clinic_visits.attr.visits', aggregation: 'sum', groupBy: 'ds_clinic_visits.attr.clinic' });
    expect(byClinic).toMatchObject({ value: 425 });
    expect(byClinic).not.toHaveProperty('breakdownKind');
    expect(await executeMetric(organisationId, { field: 'ds_clinic_visits.count', aggregation: 'count' })).toMatchObject({ value: 4 });

    const source = await describeMetricSource(organisationId, {
      kind: 'custom',
      config: { field: 'ds_clinic_visits.attr.visits', aggregation: 'sum' },
    });
    expect(source.datasets).toEqual([{ model: 'ds_clinic_visits', label: 'Clinic visits', rows: 4 }]);
    expect(source.sources).toMatchObject([{ rows: 4 }]);

    // A second upload appends rows from its own source.
    files.set('clinic_visits_apr.csv', csv('Month,Clinic,Visits\n2026-04,Karen,50'));
    const again = await reimport(dataSource.id, 'clinic_visits_apr.csv');
    await parseImportProcessor(asJob({ importRunId: again.id, fileKey: 'clinic_visits_apr.csv', organisationId }));
    await chooseDataset(organisationId, again.id);
    await processImportProcessor(asJob({ importRunId: again.id }));
    expect(await executeMetric(organisationId, { field: 'ds_clinic_visits.count', aggregation: 'count' })).toMatchObject({ value: 5 });
  });

  it("never counts another organisation's dataset with the same key", async () => {
    const { organisationId, importRun } = await parse('visits.csv', VISITS);
    await chooseDataset(organisationId, importRun.id);
    await processImportProcessor(asJob({ importRunId: importRun.id }));

    const other = await createTestOrg(prisma, 'Datasets other');
    orgIds.push(other.id);
    const otherSet = await prisma.dataset.create({ data: { organisationId: other.id, key: 'ds_clinic_visits', name: 'Clinic visits', grain: 'month' } });
    await prisma.fieldDefinition.create({ data: { organisationId: other.id, entity: 'ds_clinic_visits', key: 'visits', label: 'Visits', type: 'number' } });
    await prisma.datasetRow.create({ data: { organisationId: other.id, datasetId: otherSet.id, attributes: { visits: 9999 } } });

    expect(await executeMetric(organisationId, { field: 'ds_clinic_visits.attr.visits', aggregation: 'sum' })).toMatchObject({ value: 425 });
    expect(await executeMetric(other.id, { field: 'ds_clinic_visits.attr.visits', aggregation: 'sum' })).toMatchObject({ value: 9999 });
  });

  it('fails cleanly when the target names a dataset of another organisation', async () => {
    const { organisationId, importRun } = await parse('visits2.csv', VISITS);
    const other = await createTestOrg(prisma, 'Datasets thief');
    orgIds.push(other.id);
    const foreign = await prisma.dataset.create({ data: { organisationId: other.id, key: 'ds_foreign', name: 'Foreign', grain: 'month' } });
    const run = await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } });
    await prisma.importRun.update({
      where: { id: importRun.id },
      data: { metadata: { ...(run.metadata as object), datasetTarget: { datasetId: foreign.id, columns: [{ sourceField: 'Visits', key: 'visits', label: 'Visits', type: 'number' }] } } },
    });
    await processImportProcessor(asJob({ importRunId: importRun.id }));
    expect(await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).toMatchObject({ status: 'FAILED' });
    expect(await prisma.datasetRow.count({ where: { datasetId: foreign.id } })).toBe(0);
    expect(await prisma.datasetRow.count({ where: { organisationId } })).toBe(0);
  });

  it('suggests people for a staff file and does not ask the AI for a dataset', async () => {
    const { importRun } = await parse('staff.csv', csv('Name,Email,Department\nAmina Otieno,amina@example.com,Eng'));
    expect(mockAdvisor).not.toHaveBeenCalled();
    const meta = (await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).metadata as Meta;
    expect(meta.suggestedTarget).toBe('people');
  });
});
