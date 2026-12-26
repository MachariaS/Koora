import { afterAll, describe, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, Buffer>());
vi.mock('@koora/storage', () => ({
  readImportFile: vi.fn(async (key: string) => {
    const file = files.get(key);
    if (!file) throw new Error(`No test file ${key}`);
    return file;
  }),
}));

import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { processImportProcessor } from '../processImport';
import { asJob, createImport, mapColumns, reimport, xlsxBuffer } from './fixtures';

const csv = (text: string) => Buffer.from(text.trim() + '\n', 'utf-8');
const run = (importRunId: string) => processImportProcessor(asJob({ importRunId }));

describe.skipIf(!hasTestDatabase)('processImport', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function setup(fileKey: string, contents: Buffer, mappings: Record<string, string>, ext = 'csv') {
    files.set(fileKey, contents);
    const created = await createImport(fileKey, ext);
    orgIds.push(created.organisationId);
    await mapColumns(created.dataSource.id, mappings);
    return created;
  }

  const MAPPING = {
    'Full Name': 'fullName',
    'Work Email': 'email',
    Dept: 'department',
    Title: 'jobTitle',
    Grade: 'level',
    Office: 'location',
    Type: 'employmentType',
    Status: 'status',
    'Hire Date': 'startDate',
    'Leave Date': 'endDate',
  };

  it('creates employees, normalising types, statuses and dates, and logs bad rows', async () => {
    const { dataSource, importRun } = await setup('create.csv', csv(`
Full Name,Work Email,Dept,Title,Grade,Office,Type,Status,Hire Date,Leave Date
Amina Otieno,amina@example.com,Engineering,Engineer,L3,Nairobi,full-time,Active,2025-01-15,
,nobody@example.com,Sales,,,,,,,
Brian Kamau,,Sales,,,,Contract,terminated,2024-02-01,2026-06-30
Chao Wei,,,,,,  PT ,on leave,not a date,
Dana Lee,,,,,,Zero hours,unknown,,
`), MAPPING);

    await run(importRun.id);

    const after = await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } });
    expect(after).toMatchObject({ status: 'COMPLETE', rowsTotal: 5, rowsProcessed: 4, rowsFailed: 1 });
    expect(after.errorLog).toEqual([{ row: 3, error: 'Missing required field: fullName' }]);
    expect(after.completedAt).not.toBeNull();

    // Some rows failed: the source stays active, and the run counts the failed rows (K10).
    const source = await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSource.id } });
    expect(source.status).toBe('ACTIVE');
    expect(source.lastSyncedAt).not.toBeNull();
    expect(source.lastSyncError).toBeNull();

    const activation = await prisma.activationEvent.findMany({ where: { organisationId: dataSource.organisationId } });
    expect(activation.map((e) => e.step)).toEqual(['IMPORT_COMPLETED']);

    const byName = Object.fromEntries(
      (await prisma.employee.findMany({ where: { dataSourceId: dataSource.id } })).map((e) => [e.fullName, e]),
    );
    expect(Object.keys(byName).sort()).toEqual(['Amina Otieno', 'Brian Kamau', 'Chao Wei', 'Dana Lee']);
    expect(byName['Amina Otieno']).toMatchObject({
      email: 'amina@example.com', department: 'Engineering', jobTitle: 'Engineer', level: 'L3', location: 'Nairobi',
      employmentType: 'FULL_TIME', status: 'ACTIVE', endDate: null, externalId: null,
    });
    expect(byName['Amina Otieno']!.startDate?.toISOString().slice(0, 10)).toBe('2025-01-15');
    expect(byName['Brian Kamau']).toMatchObject({ employmentType: 'CONTRACTOR', status: 'INACTIVE' });
    expect(byName['Brian Kamau']!.endDate?.toISOString().slice(0, 10)).toBe('2026-06-30');
    // Unparseable values are left empty rather than failing the row.
    expect(byName['Chao Wei']).toMatchObject({ employmentType: 'PART_TIME', status: 'ON_LEAVE', startDate: null });
    // A value Koora does not know is kept, so Data quality can show it.
    expect(byName['Dana Lee']).toMatchObject({
      employmentType: null, status: 'ACTIVE', metadata: { unreadValues: { employmentType: 'Zero hours', status: 'unknown' } },
    });
    expect(byName['Amina Otieno']!.metadata).toBeNull();
  });

  it('updates employees matched by employee ID on a re-import instead of duplicating them', async () => {
    const mapping = { 'Employee ID': 'externalId', Name: 'fullName', Department: 'department' };
    const { dataSource, importRun } = await setup('v1.csv', csv(`
Employee ID,Name,Department
EMP-1,Amina Otieno,Engineering
EMP-2,Brian Kamau,Sales
`), mapping);
    await run(importRun.id);

    files.set('v2.csv', csv(`
Employee ID,Name,Department
EMP-1,Amina Otieno,Platform
EMP-3,Chao Wei,Finance
`));
    const second = await reimport(dataSource.id, 'v2.csv');
    await run(second.id);

    const employees = await prisma.employee.findMany({ where: { dataSourceId: dataSource.id }, orderBy: { externalId: 'asc' } });
    expect(employees.map((e) => [e.externalId, e.fullName, e.department])).toEqual([
      ['EMP-1', 'Amina Otieno', 'Platform'],
      ['EMP-2', 'Brian Kamau', 'Sales'],
      ['EMP-3', 'Chao Wei', 'Finance'],
    ]);
    expect(await prisma.importRun.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ status: 'COMPLETE', rowsProcessed: 2 });
  });

  it('reads a file again after its mapping changes, updating the same people (F3.5)', async () => {
    const contents = csv(`
Name,Email,Team,Office
Amina Otieno,amina@example.com,Engineering,Nairobi
Brian Kamau,brian@example.com,Sales,Kampala
Chao Wei,,Finance,Lagos
`);
    // First mapped with Office as the department and Team skipped.
    const { dataSource, importRun } = await setup('remap.csv', contents, { Name: 'fullName', Email: 'email', Office: 'department' });
    await run(importRun.id);
    const before = await prisma.employee.findMany({ where: { dataSourceId: dataSource.id }, orderBy: { fullName: 'asc' } });
    expect(before.map((e) => e.department)).toEqual(['Nairobi', 'Kampala', 'Lagos']);

    await prisma.fieldMapping.updateMany({ where: { dataSourceId: dataSource.id, sourceField: 'Office' }, data: { canonicalField: 'location' } });
    await prisma.fieldMapping.create({ data: { dataSourceId: dataSource.id, sourceField: 'Team', canonicalField: 'department', confirmedByUser: true } });
    const again = await reimport(dataSource.id, 'remap.csv');
    await run(again.id);

    const after = await prisma.employee.findMany({ where: { dataSourceId: dataSource.id }, orderBy: { fullName: 'asc' } });
    expect(after.map((e) => e.id)).toEqual(before.map((e) => e.id));
    expect(after.map((e) => [e.fullName, e.department, e.location])).toEqual([
      ['Amina Otieno', 'Engineering', 'Nairobi'],
      ['Brian Kamau', 'Sales', 'Kampala'],
      ['Chao Wei', 'Finance', 'Lagos'],
    ]);

    // Skipping a column clears what it filled.
    await prisma.fieldMapping.updateMany({ where: { dataSourceId: dataSource.id, sourceField: 'Office' }, data: { canonicalField: '' } });
    const third = await reimport(dataSource.id, 'remap.csv');
    await run(third.id);
    const cleared = await prisma.employee.findMany({ where: { dataSourceId: dataSource.id } });
    expect(cleared).toHaveLength(3);
    expect(cleared.every((e) => e.location === null)).toBe(true);
  });

  it('reads the first sheet of an .xlsx file, including Excel serial dates', async () => {
    const { dataSource, importRun } = await setup('staff.xlsx', xlsxBuffer([
      ['Employee ID', 'Name', 'Hire Date'],
      [101, 'Amina Otieno', 45672], // 15 Jan 2025
      [102, 'Brian Kamau', '2024-02-01'],
    ]), { 'Employee ID': 'externalId', Name: 'fullName', 'Hire Date': 'startDate' }, 'xlsx');

    await run(importRun.id);

    const employees = await prisma.employee.findMany({ where: { dataSourceId: dataSource.id }, orderBy: { externalId: 'asc' } });
    expect(employees.map((e) => e.externalId)).toEqual(['101', '102']);
    const start = employees[0]!.startDate!;
    expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2025, 0, 15]);
  });

  it('ignores mappings the user has not confirmed', async () => {
    const { dataSource, importRun } = await setup('unconfirmed.csv', csv(`
Name,Dept
Amina Otieno,Engineering
`), { Name: 'fullName' });
    await mapColumns(dataSource.id, { Dept: 'department' }, false);

    await run(importRun.id);
    const employee = await prisma.employee.findFirstOrThrow({ where: { dataSourceId: dataSource.id } });
    expect(employee.department).toBeNull();
  });

  it('marks the run FAILED and the source in error when every row fails (K10)', async () => {
    const { importRun, organisationId, dataSource } = await setup('all-bad.csv', csv(`
Name,Dept
,Engineering
,Sales
`), { Name: 'fullName' });
    const lastGood = new Date('2026-12-01T08:00:00Z');
    await prisma.dataSource.update({ where: { id: dataSource.id }, data: { status: 'ACTIVE', lastSyncedAt: lastGood } });

    await run(importRun.id);
    expect(await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).toMatchObject({
      status: 'FAILED', rowsTotal: 2, rowsProcessed: 0, rowsFailed: 2,
    });
    expect(await prisma.activationEvent.count({ where: { organisationId } })).toBe(0);
    // The source says so, and keeps the time of its last good sync.
    const source = await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSource.id } });
    expect(source.status).toBe('ERROR');
    expect(source.lastSyncedAt).toEqual(lastGood);
    expect(source.lastSyncError).toBe('None of the 2 rows could be imported. Row 2: Missing required field: fullName');
    expect(source.lastSyncAttemptAt).not.toBeNull();
  });

  it('clears an earlier error once a later import brings rows in (K10)', async () => {
    const { importRun, dataSource } = await setup('recovered.csv', csv(`
Name,Dept
Amina Otieno,Engineering
,Sales
`), { Name: 'fullName' });
    await prisma.dataSource.update({ where: { id: dataSource.id }, data: { status: 'ERROR', lastSyncError: 'None of the 2 rows could be imported.', syncFailureCount: 1 } });

    await run(importRun.id);
    const source = await prisma.dataSource.findUniqueOrThrow({ where: { id: dataSource.id } });
    expect(source).toMatchObject({ status: 'ACTIVE', lastSyncError: null, syncFailureCount: 0 });
    expect(await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).toMatchObject({ status: 'COMPLETE', rowsFailed: 1 });
  });

  it('completes an empty file without error', async () => {
    const { importRun, organisationId } = await setup('empty.csv', csv('Name,Dept'), { Name: 'fullName' });
    await run(importRun.id);
    expect(await prisma.importRun.findUniqueOrThrow({ where: { id: importRun.id } })).toMatchObject({
      status: 'COMPLETE', rowsTotal: 0, errorLog: null,
    });
    // An import with no rows doesn't count as activation.
    expect(await prisma.activationEvent.count({ where: { organisationId } })).toBe(0);
  });

  it('throws for an unknown run or a run with no file', async () => {
    await expect(run('missing-run')).rejects.toThrow();

    const { importRun } = await setup('unused.csv', csv('Name'), { Name: 'fullName' });
    await prisma.importRun.update({ where: { id: importRun.id }, data: { metadata: {} } });
    await expect(run(importRun.id)).rejects.toThrow('No fileKey in ImportRun metadata');
  });
});
