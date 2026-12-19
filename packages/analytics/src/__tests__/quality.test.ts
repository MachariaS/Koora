import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { getDataQuality, removeValueMeaning, setEmployeeStartDate, setValueMeaning, type QualityIssueKind, type QualityReport } from '../quality';

const now = new Date('2026-05-13T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
const find = (report: QualityReport, kind: QualityIssueKind) => report.issues.find((i) => i.kind === kind)!;

describe.skipIf(!hasTestDatabase)('data quality', () => {
  let orgId: string;
  let otherOrgId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Quality')).id;
    otherOrgId = (await createTestOrg(prisma, 'Quality other')).id;

    const sheet = await prisma.dataSource.create({
      data: { organisationId: orgId, name: 'HR sheet', kind: 'GOOGLE_SHEETS', status: 'ACTIVE', syncFrequency: 'DAILY', lastSyncedAt: daysAgo(5) },
    });
    const broken = await prisma.dataSource.create({
      data: { organisationId: orgId, name: 'ATS', kind: 'GREENHOUSE', status: 'ERROR', lastSyncedAt: daysAgo(1), lastSyncError: 'Greenhouse said 401: key revoked' },
    });
    const fresh = await prisma.dataSource.create({
      data: { organisationId: orgId, name: 'Fresh', kind: 'AIRTABLE', status: 'ACTIVE', syncFrequency: 'DAILY', lastSyncedAt: daysAgo(1) },
    });
    const csv = await prisma.dataSource.create({ data: { organisationId: orgId, name: 'Upload', kind: 'CSV', status: 'ACTIVE' } });
    ids.sheet = sheet.id;
    ids.broken = broken.id;
    ids.csv = csv.id;

    await prisma.fieldMapping.createMany({
      data: [
        { dataSourceId: sheet.id, sourceField: 'Name', canonicalField: 'fullName', confirmedByUser: true },
        { dataSourceId: sheet.id, sourceField: 'Type', canonicalField: 'employmentType', confirmedByUser: true },
        { dataSourceId: sheet.id, sourceField: 'Cost centre', canonicalField: '', confirmedByUser: false },
        { dataSourceId: sheet.id, sourceField: 'Notes', canonicalField: '', confirmedByUser: true },
        { dataSourceId: fresh.id, sourceField: 'Name', canonicalField: 'fullName', confirmedByUser: true },
      ],
    });

    const emp = async (key: string, data: Record<string, unknown>) => {
      ids[key] = (await prisma.employee.create({ data: { organisationId: orgId, fullName: key, startDate: daysAgo(100), ...data } })).id;
    };
    await emp('No Start', { startDate: null, dataSourceId: sheet.id, employmentType: 'FULL_TIME' });
    await emp('Dup A', { email: 'dup@acme.test', dataSourceId: sheet.id, employmentType: 'FULL_TIME' });
    await emp('Dup B', { email: 'DUP@acme.test ', dataSourceId: csv.id });
    await emp('Same Name', {});
    await emp('same  name', { dataSourceId: csv.id });
    await emp('Has Email', { email: 'a@acme.test' });
    await emp('has email', { email: 'b@acme.test' });
    await emp('Odd Type', { dataSourceId: sheet.id, employmentType: null });
    await emp('Zero One', { dataSourceId: sheet.id, employmentType: null, metadata: { unreadValues: { employmentType: 'Zero hours' } } });
    await emp('Zero Two', { dataSourceId: sheet.id, employmentType: null, metadata: { unreadValues: { employmentType: 'zero-hours', status: 'Seconded' } } });
    await emp('Fresh Person', { dataSourceId: fresh.id, employmentType: null });

    // An old failure fixed by a later run, and a current one.
    await prisma.importRun.create({ data: { dataSourceId: csv.id, status: 'COMPLETE', rowsTotal: 10, rowsFailed: 3, createdAt: daysAgo(20) } });
    await prisma.importRun.create({ data: { dataSourceId: csv.id, status: 'COMPLETE', rowsTotal: 10, rowsFailed: 0, createdAt: daysAgo(10) } });
    ids.run = (await prisma.importRun.create({ data: { dataSourceId: sheet.id, status: 'COMPLETE', rowsTotal: 8, rowsFailed: 2, createdAt: daysAgo(5) } })).id;

    // Another organisation's problems must not appear.
    const other = await prisma.dataSource.create({ data: { organisationId: otherOrgId, name: 'Other ATS', kind: 'GREENHOUSE', status: 'ERROR' } });
    await prisma.employee.create({ data: { organisationId: otherOrgId, fullName: 'Other Person', email: 'dup@acme.test' } });
    await prisma.importRun.create({ data: { dataSourceId: other.id, status: 'FAILED', rowsTotal: 1, rowsFailed: 1, createdAt: daysAgo(1) } });
  });

  afterAll(async () => {
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
  });

  it('finds each kind of issue with a fix and links', async () => {
    const report = await getDataQuality(orgId, now);
    expect(report.employees).toBe(11);

    expect(find(report, 'missing_start_date').rows.map((r) => r.label)).toEqual(['No Start']);

    const dups = find(report, 'duplicate_employee');
    expect(dups.rows.map((r) => r.label).sort()).toEqual(['Dup A', 'Dup B', 'Same Name', 'same  name'].sort());
    expect(dups.rows.find((r) => r.label === 'Dup A')!.detail).toMatch(/^2 records with this email/);

    const unmapped = find(report, 'unmapped_value');
    // One row per value that could not be read, and one for people with none.
    expect(unmapped.rows.map((r) => r.label)).toEqual(['HR sheet', '“Zero hours”', '“Seconded”', 'HR sheet']);
    expect(unmapped.rows[1]!.detail).toMatch(/^Employment type of 2 people in HR sheet\. Koora reads full-time/);
    expect(unmapped.rows[2]!.detail).toMatch(/^Status of 1 person in HR sheet\./);
    expect(unmapped.rows[3]!.detail).toMatch(/^1 person without an employment type\./);
    expect(unmapped.rows[0]!.detail).toBe('1 column not mapped yet: Cost centre');

    const failed = find(report, 'failed_import_rows');
    expect(failed.rows).toEqual([expect.objectContaining({ id: ids.run, label: 'HR sheet', link: `/imports/${ids.run}`, detail: expect.stringMatching(/^2 of 8 rows failed/) })]);

    const stale = find(report, 'stale_source');
    expect(stale.rows.map((r) => [r.label, r.detail])).toEqual([
      ['ATS', 'Last sync failed: Greenhouse said 401: key revoked'],
      ['HR sheet', 'Last synced 5 days ago (2026-05-08)'],
    ]);

    for (const i of report.issues) expect(i.fix.length).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain('Other');
    const counts = report.issues.map((i) => i.count);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it('gives a value a meaning for everyone who has it, in one organisation, and takes it back', async () => {
    const outsider = await prisma.employee.create({
      data: { organisationId: otherOrgId, fullName: 'Outsider', metadata: { unreadValues: { employmentType: 'Zero hours' } } },
    });
    const types = async () =>
      (await prisma.employee.findMany({ where: { id: { in: [ids['Zero One']!, ids['Zero Two']!, outsider.id] } }, orderBy: { fullName: 'asc' } })).map((e) => e.employmentType);

    const { id, people } = await setValueMeaning(orgId, 'employmentType', 'ZERO HOURS', 'PART_TIME');
    expect(people).toBe(2);
    expect(await types()).toEqual([null, 'PART_TIME', 'PART_TIME']);
    const report = await getDataQuality(orgId, now);
    expect(report.meanings).toEqual([{ id, field: 'employmentType', value: 'ZERO HOURS', meaning: 'PART_TIME', people: 2 }]);
    expect(find(report, 'unmapped_value').rows.map((r) => r.label)).toEqual(['HR sheet', '“Seconded”', 'HR sheet']);
    expect((await getDataQuality(otherOrgId, now)).meanings).toEqual([]);

    expect(await removeValueMeaning(otherOrgId, id)).toBeNull();
    expect(await removeValueMeaning(orgId, id)).toEqual({ field: 'employmentType', value: 'ZERO HOURS', people: 2 });
    expect(await types()).toEqual([null, null, null]);
  });

  it('refuses meanings that do not exist and values Koora already knows', async () => {
    await expect(setValueMeaning(orgId, 'status', 'Seconded', 'FULL_TIME')).rejects.toThrow(/listed meanings/);
    await expect(setValueMeaning(orgId, 'employmentType', 'Contract', 'FULL_TIME')).rejects.toThrow(/already knows/);
  });

  it('sets a start date only within the organisation, and returns the old one for undo', async () => {
    expect(await setEmployeeStartDate(otherOrgId, ids['No Start']!, new Date('2024-01-01'))).toBeNull();
    const fixed = await setEmployeeStartDate(orgId, ids['No Start']!, new Date('2024-01-01T00:00:00Z'));
    expect(fixed).toEqual({ id: ids['No Start'], startDate: '2024-01-01T00:00:00.000Z', previousStartDate: null });
    expect(find(await getDataQuality(orgId, now), 'missing_start_date').count).toBe(0);
    await setEmployeeStartDate(orgId, ids['No Start']!, null);
    expect(find(await getDataQuality(orgId, now), 'missing_start_date').count).toBe(1);
  });
});
