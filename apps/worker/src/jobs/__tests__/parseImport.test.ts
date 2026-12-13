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
import { suggestColumnMappings } from '../../lib/ai/columnMapper.js';
import { parseImportProcessor } from '../parseImport';
import { asJob, createImport, mapColumns, xlsxBuffer } from './fixtures';

const mockAI = vi.mocked(suggestColumnMappings);
const csv = (text: string) => Buffer.from(text.trim() + '\n', 'utf-8');

describe.skipIf(!hasTestDatabase)('parseImport', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  beforeEach(() => {
    mockAI.mockReset();
    mockAI.mockResolvedValue([]);
  });

  async function setup(fileKey: string, contents: Buffer, ext = 'csv') {
    files.set(fileKey, contents);
    const created = await createImport(fileKey, ext);
    orgIds.push(created.organisationId);
    const parse = () => parseImportProcessor(asJob({ importRunId: created.importRun.id, fileKey, organisationId: created.organisationId }));
    return { ...created, parse };
  }

  const mappingsOf = async (dataSourceId: string) =>
    Object.fromEntries(
      (await prisma.fieldMapping.findMany({ where: { dataSourceId } })).map((m) => [
        m.sourceField,
        { field: m.canonicalField, confidence: m.confidence, ai: m.aiSuggested, confirmed: m.confirmedByUser, label: m.customLabel, type: m.customType, sensitive: m.sensitiveCategory },
      ]),
    );

  const STAFF_CSV = csv(`
Full Name,Work Email,Dept Code,Cost Centre
Amina Otieno,amina@example.com,ENG,CC-100
Brian Kamau,brian@example.com,SLS,CC-200
Chao Wei,chao@example.com,ENG,CC-100
Dana Lee,dana@example.com,FIN,CC-300
Esi Mensah,esi@example.com,ENG,CC-100
Femi Ade,femi@example.com,OPS,CC-400
Grace Ito,grace@example.com,SLS,CC-200
`);

  it('stores columns and samples, suggests mappings, and asks AI only about unclear columns', async () => {
    const { dataSource, importRun, organisationId, parse } = await setup('staff.csv', STAFF_CSV);
    mockAI.mockResolvedValue([
      { sourceField: 'Dept Code', canonicalField: 'department', confidence: 0.85, reasoning: 'codes for teams' },
      { sourceField: 'Cost Centre', canonicalField: null, confidence: 0, reasoning: 'no match' },
    ]);

    await parse();

    expect(mockAI).toHaveBeenCalledTimes(1);
    expect(mockAI).toHaveBeenCalledWith({
      organisationId,
      sourceColumns: [
        { name: 'Dept Code', sampleValues: ['ENG', 'SLS', 'ENG'] },
        { name: 'Cost Centre', sampleValues: ['CC-100', 'CC-200', 'CC-100'] },
      ],
    });

    const run = await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } });
    expect(run).toMatchObject({ status: 'MAPPED_PENDING', rowsTotal: 7 });
    const meta = run.metadata as { fileKey: string; columns: string[]; sampleRows: unknown[]; totalRows: number };
    expect(meta).toMatchObject({ fileKey: 'staff.csv', columns: ['Full Name', 'Work Email', 'Dept Code', 'Cost Centre'], totalRows: 7 });
    expect(meta.sampleRows).toHaveLength(5);

    expect(await mappingsOf(dataSource.id)).toEqual({
      'Full Name': { field: 'fullName', confidence: 1, ai: false, confirmed: false, label: null, type: null, sensitive: null },
      'Work Email': { field: 'email', confidence: 1, ai: false, confirmed: false, label: null, type: null, sensitive: null },
      'Dept Code': { field: 'department', confidence: 0.85, ai: true, confirmed: false, label: null, type: null, sensitive: null },
      // No core match: kept as a custom field instead of being dropped (F3.1).
      'Cost Centre': { field: 'custom:cost_centre', confidence: 0, ai: false, confirmed: false, label: 'Cost centre', type: 'string', sensitive: null },
    });
  });

  it('keeps mappings the user already confirmed and refreshes the rest', async () => {
    const { dataSource, parse } = await setup('again.csv', STAFF_CSV);
    await mapColumns(dataSource.id, { 'Dept Code': 'level' });
    await prisma.fieldMapping.create({
      data: { dataSourceId: dataSource.id, sourceField: 'Work Email', canonicalField: 'location', confidence: 0.2 },
    });

    await parse();

    const mappings = await mappingsOf(dataSource.id);
    expect(mappings['Dept Code']).toMatchObject({ field: 'level', confirmed: true });
    expect(mappings['Work Email']).toMatchObject({ field: 'email', confidence: 1 });
  });

  it('does not replace a string match with a weaker AI guess, and keeps weak guesses as custom fields', async () => {
    const { dataSource, parse } = await setup('weak.csv', csv(`
Locaton,Mystery
Nairobi,x
`));
    // "Locaton" fuzzy-matches "location" above 0.7, so only "Mystery" goes to the AI.
    // The AI also offers a weaker guess for "Locaton"; the string match must win.
    mockAI.mockResolvedValue([
      { sourceField: 'Mystery', canonicalField: 'level', confidence: 0.4, reasoning: '' },
      { sourceField: 'Locaton', canonicalField: 'department', confidence: 0.5, reasoning: '' },
    ]);

    await parse();
    const mappings = await mappingsOf(dataSource.id);
    expect(mappings.Locaton).toMatchObject({ field: 'location', ai: false });
    expect(mappings.Mystery).toMatchObject({ field: 'custom:mystery', confidence: 0.4, ai: true, label: 'Mystery' });
  });

  it('skips the AI call when every column matches confidently', async () => {
    const { parse } = await setup('clear.csv', csv(`
Name,Email
Amina Otieno,amina@example.com
`));
    await parse();
    expect(mockAI).not.toHaveBeenCalled();
  });

  it('parses .xlsx uploads', async () => {
    const { dataSource, importRun, parse } = await setup('staff.xlsx', xlsxBuffer([
      ['Employee ID', 'Name'],
      [1, 'Amina Otieno'],
      [2, 'Brian Kamau'],
    ]), 'xlsx');

    await parse();

    const run = await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } });
    expect(run.rowsTotal).toBe(2);
    expect((run.metadata as { columns: string[] }).columns).toEqual(['Employee ID', 'Name']);
    expect(Object.keys(await mappingsOf(dataSource.id)).sort()).toEqual(['Employee ID', 'Name']);
  });

  it('throws for an unknown import run', async () => {
    await expect(parseImportProcessor(asJob({ importRunId: 'missing', fileKey: 'x.csv', organisationId: 'org' }))).rejects.toThrow();
  });
});
