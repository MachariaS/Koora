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
// Datasets (F3.2): the advisor is never called for real in tests.
vi.mock('../../lib/ai/datasetAdvisor.js', () => ({ adviseDataset: vi.fn(async () => null) }));

import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { executeMetric, getCustomMetricFields } from '@koora/analytics';
import { suggestColumnMappings } from '../../lib/ai/columnMapper.js';
import { parseImportProcessor } from '../parseImport';
import { processImportProcessor } from '../processImport';
import { asJob, createImport, reimport } from './fixtures';

const mockAI = vi.mocked(suggestColumnMappings);
const csv = (text: string) => Buffer.from(text.trim() + '\n', 'utf-8');

describe.skipIf(!hasTestDatabase)('custom fields from an import (F3.1)', { timeout: 20_000 }, () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });
  beforeEach(() => mockAI.mockReset());

  /** Parses, then confirms every suggestion as the mapping screen would by default. */
  async function parseAndConfirm(fileKey: string, contents: Buffer) {
    files.set(fileKey, contents);
    const created = await createImport(fileKey);
    orgIds.push(created.organisationId);
    await parseImportProcessor(asJob({ importRunId: created.importRun.id, fileKey, organisationId: created.organisationId }));
    await prisma.fieldMapping.updateMany({ where: { dataSourceId: created.dataSource.id }, data: { confirmedByUser: true } });
    return created;
  }

  it('keeps all 5 unknown columns, and they reach the metric builder', async () => {
    mockAI.mockResolvedValue([
      { sourceField: 'CC', canonicalField: null, confidence: 0, customLabel: 'Cost centre', customType: 'enum', sensitive: null, reasoning: '' },
      { sourceField: 'Bonus KES', canonicalField: 'salary', confidence: 0.3, customLabel: null, customType: 'number', sensitive: null, reasoning: '' },
    ]);
    const { organisationId, dataSource, importRun } = await parseAndConfirm('five.csv', csv(`
Name,Email,CC,Bonus KES,Shirt Size,Last Review,Union Member
Amina Otieno,amina@example.com,CC-1,"12,000",M,2026-03-01,yes
Brian Kamau,brian@example.com,CC-2,8000,L,2026-04-15,no
Chao Wei,chao@example.com,CC-1,,S,not a date,yes
`));

    const mappings = await prisma.fieldMapping.findMany({ where: { dataSourceId: dataSource.id }, orderBy: { sourceField: 'asc' } });
    expect(mappings.filter((m) => m.canonicalField.startsWith('custom:')).map((m) => [m.sourceField, m.canonicalField, m.customType])).toEqual([
      ['Bonus KES', 'custom:salary', 'number'],
      ['CC', 'custom:cost_centre', 'enum'],
      ['Last Review', 'custom:last_review', 'date'],
      ['Shirt Size', 'custom:shirt_size', 'string'],
      ['Union Member', 'custom:union_member', 'string'],
    ]);

    await processImportProcessor(asJob({ importRunId: importRun.id }));

    const defs = await prisma.fieldDefinition.findMany({ where: { organisationId }, orderBy: { key: 'asc' } });
    expect(defs.map((d) => [d.key, d.label, d.type])).toEqual([
      ['cost_centre', 'Cost centre', 'enum'],
      ['last_review', 'Last review', 'date'],
      ['salary', 'Salary', 'number'],
      ['shirt_size', 'Shirt size', 'string'],
      ['union_member', 'Union member', 'string'],
    ]);
    expect(defs.find((d) => d.key === 'cost_centre')?.allowedValues).toEqual(['CC-1', 'CC-2']);

    const amina = await prisma.employee.findFirstOrThrow({ where: { organisationId, fullName: 'Amina Otieno' } });
    expect(amina.attributes).toEqual({
      cost_centre: 'CC-1',
      salary: 12000,
      shirt_size: 'M',
      last_review: new Date('2026-03-01').toISOString(),
      union_member: 'yes',
    });
    // A bad value is left out; the row still imports.
    const chao = await prisma.employee.findFirstOrThrow({ where: { organisationId, fullName: 'Chao Wei' } });
    expect(chao.attributes).toEqual({ cost_centre: 'CC-1', shirt_size: 'S', union_member: 'yes' });

    const fields = await getCustomMetricFields(organisationId);
    expect(Object.keys(fields).sort()).toEqual([
      'employee.attr.cost_centre',
      'employee.attr.last_review',
      'employee.attr.salary',
      'employee.attr.shirt_size',
      'employee.attr.union_member',
    ]);
    const total = await executeMetric(organisationId, { field: 'employee.attr.salary', aggregation: 'sum', groupBy: 'employee.attr.cost_centre' });
    expect(total).toMatchObject({ value: 20000, breakdown: [{ label: 'CC-1', value: 12000 }, { label: 'CC-2', value: 8000 }] });
  });

  it('blocks health, religion and biometric columns and never sends them to the AI', async () => {
    mockAI.mockResolvedValue([
      { sourceField: 'Notes', canonicalField: null, confidence: 0, customLabel: 'Notes', customType: 'string', sensitive: 'health', reasoning: '' },
    ]);
    const { organisationId, dataSource, importRun } = await parseAndConfirm('sensitive.csv', csv(`
Name,Medical Condition,Religion,Fingerprint ID,Notes
Amina Otieno,asthma,x,abc,diabetic
`));

    const sent = mockAI.mock.calls[0]![0].sourceColumns.map((c) => c.name);
    expect(sent).toEqual(['Notes']);

    const mappings = Object.fromEntries(
      (await prisma.fieldMapping.findMany({ where: { dataSourceId: dataSource.id } })).map((m) => [m.sourceField, [m.canonicalField, m.sensitiveCategory]]),
    );
    expect(mappings).toMatchObject({
      'Medical Condition': ['', 'health'],
      Religion: ['', 'religion'],
      'Fingerprint ID': ['', 'biometric'],
      Notes: ['', 'health'],
    });

    // Even a mapping forced to a custom field is ignored for a sensitive column.
    await prisma.fieldMapping.updateMany({ where: { dataSourceId: dataSource.id, sourceField: 'Religion' }, data: { canonicalField: 'custom:religion' } });
    await processImportProcessor(asJob({ importRunId: importRun.id }));
    expect(await prisma.fieldDefinition.count({ where: { organisationId } })).toBe(0);
    const emp = await prisma.employee.findFirstOrThrow({ where: { organisationId } });
    expect(emp.attributes).toBeNull();
  });

  it('keeps a field definition stable across re-imports', async () => {
    mockAI.mockResolvedValue([]);
    const { organisationId, dataSource, importRun } = await parseAndConfirm('stable.csv', csv(`
Name,Employee ID,Squad
Amina Otieno,E1,Blue
`));
    await processImportProcessor(asJob({ importRunId: importRun.id }));
    await prisma.fieldDefinition.update({
      where: { organisationId_entity_key: { organisationId, entity: 'employee', key: 'squad' } },
      data: { label: 'Squad (renamed)' },
    });

    files.set('stable2.csv', csv(`
Name,Employee ID,Squad
Amina Otieno,E1,Green
`));
    const again = await reimport(dataSource.id, 'stable2.csv');
    await processImportProcessor(asJob({ importRunId: again.id }));

    const defs = await prisma.fieldDefinition.findMany({ where: { organisationId } });
    expect(defs.map((d) => d.label)).toEqual(['Squad (renamed)']);
    const emp = await prisma.employee.findFirstOrThrow({ where: { organisationId } });
    expect(emp.attributes).toEqual({ squad: 'Green' });
  });
});
