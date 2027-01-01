// The Koora Sample workbook from chosen to imported, twice, through the real
// worker jobs and a real database (F4). Only the reading of the tabs is faked.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';

const sheets = vi.hoisted(() => ({ tabs: {} as Record<string, Record<string, string | number | null>[]>, broken: new Set<string>() }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  readSourceRows: vi.fn(async (source: { credentials: { tab: string } }) => {
    const { tab } = source.credentials;
    if (sheets.broken.has(tab)) throw new Error('The sheet did not answer');
    const rows = structuredClone(sheets.tabs[tab]!);
    return { columns: Object.keys(rows[0] ?? {}), rows };
  }),
}));
const ai = vi.hoisted(() => ({ columns: vi.fn(async () => []), dataset: vi.fn(async () => null) }));
vi.mock('../../../worker/src/lib/ai/columnMapper', () => ({ suggestColumnMappings: ai.columns }));
vi.mock('../../../worker/src/lib/ai/datasetAdvisor', () => ({ adviseDataset: ai.dataset }));

import { prisma, type TabMetadata } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { importWorkbookProcessor } from '../../../worker/src/jobs/importWorkbook';
import { parseWorkbookProcessor } from '../../../worker/src/jobs/parseWorkbook';
import { SAMPLE_ROWS, SAMPLE_WORKBOOK, type SampleTab } from '../testing/sampleWorkbook';
import { claimTab, describeWorkbook, inKoora, loadWorkbook, tabsToImport } from '../workbooks';

const NO_WAIT: number[] = [];
/** Datasets are named in sentence case: "Time Off" becomes "Time off". */
const named = (counts: Record<string, number>) =>
  Object.fromEntries(Object.entries(counts).map(([name, n]) => [name.charAt(0) + name.slice(1).toLowerCase(), n]));

describe.skipIf(!hasTestDatabase)('importing a whole workbook (F4)', { timeout: 60_000 }, () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sheets.tabs = SAMPLE_WORKBOOK;
    sheets.broken.clear();
  });

  /** The tabs as the chooser leaves them: one source and one import run each. */
  async function choose(names: SampleTab[]) {
    const org = await createTestOrg(prisma, 'Workbook');
    orgIds.push(org.id);
    const user = await createTestUser(prisma, { organisationId: org.id });
    const workbookId = `wb-${org.id}`;
    for (const [position, name] of names.entries()) {
      const source = await prisma.dataSource.create({ data: { organisationId: org.id, name, kind: 'GOOGLE_SHEETS', credentials: { tab: name } } });
      await prisma.importRun.create({
        data: { dataSourceId: source.id, status: 'QUEUED', metadata: { fileName: name, sheet: true, workbook: workbookId, position, as: name === 'Employees' ? 'people' : 'dataset' } },
      });
    }
    const data = { workbookId, organisationId: org.id, userId: user.id };
    const view = async () => describeWorkbook(await loadWorkbook(org.id, workbookId), await inKoora(org.id));
    const read = () => parseWorkbookProcessor({ data } as Job<typeof data>, NO_WAIT);
    const run = async (again = false) => {
      for (const r of tabsToImport(await loadWorkbook(org.id, workbookId), again)) await claimTab(r, { organisationId: org.id, userId: user.id });
      await importWorkbookProcessor({ data } as Job<typeof data>, NO_WAIT);
    };
    return { orgId: org.id, workbookId, view, read, run };
  }

  async function inDatabase(orgId: string) {
    const datasets = await prisma.dataset.findMany({ where: { organisationId: orgId }, select: { name: true, _count: { select: { rows: true } } } });
    return {
      Employees: await prisma.employee.count({ where: { organisationId: orgId } }),
      Jobs: await prisma.pipelineRole.count({ where: { organisationId: orgId } }),
      Applications: await prisma.application.count({ where: { pipelineRole: { organisationId: orgId } } }),
      Offers: await prisma.offer.count({ where: { organisationId: orgId } }),
      ...Object.fromEntries(datasets.map((d) => [d.name, d._count.rows])),
    };
  }

  it('imports all 14 tabs with the expected row counts, and a second time adds nothing', async () => {
    const names = Object.keys(SAMPLE_WORKBOOK) as SampleTab[];
    const { orgId, view, read, run } = await choose(names);
    await read();

    const ready = await view();
    expect(ready.map((t) => [t.title, t.decision]).filter(([, d]) => d)).toEqual([]);
    expect(Object.fromEntries(ready.map((t) => [t.title, t.rows]))).toEqual(SAMPLE_ROWS);
    expect(ready.slice(0, 4).map((t) => [t.title, t.as])).toEqual([['Employees', 'people'], ['Jobs', 'jobs'], ['Applications', 'applications'], ['Offers', 'offers']]);
    expect(ready.slice(4).every((t) => t.as === 'dataset')).toBe(true);
    // The AI is not asked about tabs of other data: 14 tabs would use up its daily limit.
    expect(ai.dataset).not.toHaveBeenCalled();
    expect(ai.columns.mock.calls.length).toBeLessThanOrEqual(1);

    // Found before anything was in Koora.
    const links = ready.flatMap((t) => t.links.map((l) => `${t.title}.${l.column} > ${l.toTitle}.${l.toColumn}`));
    expect(links).toEqual(expect.arrayContaining([
      'Compensation.Employee ID > Employees.Employee ID',
      'Time Off.Employee ID > Employees.Employee ID',
      'Performance Reviews.Employee ID > Employees.Employee ID',
      'Interviews.Application ID > Applications.Application ID',
      'Stage History.Application ID > Applications.Application ID',
      'Applications.Candidate ID > Candidates.Candidate ID',
      'Employees.Department > Departments.Department Name',
    ]));

    await run();
    const done = await view();
    expect(done.filter((t) => t.state !== 'done' || t.rowsFailed || t.notes.length)).toEqual([]);
    expect(Object.fromEntries(done.map((t) => [t.title, t.rowsImported]))).toEqual(SAMPLE_ROWS);
    expect(await inDatabase(orgId)).toEqual(named(SAMPLE_ROWS));
    const made = await prisma.datasetLink.count({ where: { organisationId: orgId, archivedAt: null } });
    expect(made).toBe(links.length);

    // One removed by hand stays removed when everything is imported again.
    const first = await prisma.datasetLink.findFirstOrThrow({ where: { organisationId: orgId } });
    await prisma.datasetLink.update({ where: { id: first.id }, data: { archivedAt: new Date() } });
    await run(true);
    expect((await view()).every((t) => t.state === 'done' && !t.rowsFailed)).toBe(true);
    expect(await inDatabase(orgId)).toEqual(named(SAMPLE_ROWS));
    expect(await prisma.datasetLink.count({ where: { organisationId: orgId, archivedAt: null } })).toBe(made - 1);
    expect(await prisma.dataset.count({ where: { organisationId: orgId } })).toBe(10);
  });

  it('carries on past a failed tab, holding back only what needs it, and picks up from there', async () => {
    const { orgId, view, read, run } = await choose(['Employees', 'Jobs', 'Applications', 'Offers', 'Time Off']);
    await read();
    sheets.broken.add('Jobs');
    await run();
    const states = Object.fromEntries((await view()).map((t) => [t.title, t.state]));
    expect(states).toEqual({ Employees: 'done', Jobs: 'failed', Applications: 'failed', Offers: 'failed', 'Time Off': 'done' });
    const applications = (await view()).find((t) => t.title === 'Applications')!;
    expect(applications.error).toContain('needs the jobs in "Jobs"');

    sheets.broken.clear();
    await run();
    expect((await view()).every((t) => t.state === 'done')).toBe(true);
    expect(await inDatabase(orgId)).toEqual({ Employees: 60, Jobs: 22, Applications: 874, Offers: 25, 'Time off': 140 });
  });

  it('reads the other tabs when one cannot be read, and asks about what it cannot settle', async () => {
    sheets.broken.add('Jobs');
    const { view, read } = await choose(['Jobs', 'Applications', 'Time Off']);
    await read();
    const tabs = await view();
    expect(Object.fromEntries(tabs.map((t) => [t.title, t.state]))).toEqual({ Jobs: 'unread', Applications: 'ready', 'Time Off': 'ready' });
    expect(tabs.find((t) => t.title === 'Applications')!.decision).toContain('There are no jobs in Koora or in this workbook');
  });

  it('starts a tab once when two people press Import all together', async () => {
    const { orgId, workbookId, read } = await choose(['Time Off']);
    await read();
    const [run] = await loadWorkbook(orgId, workbookId);
    const user = await prisma.user.findFirstOrThrow({ where: { organisationId: orgId } });
    const claims = await Promise.all([1, 2].map(() => claimTab(run!, { organisationId: orgId, userId: user.id })));
    expect(claims.sort()).toEqual([false, true]);
    expect(await prisma.dataset.count({ where: { organisationId: orgId } })).toBe(1);
    expect(((await loadWorkbook(orgId, workbookId))[0]!.metadata as TabMetadata).started).toBe(true);
  });

  it('never shows another organisation’s workbook', async () => {
    const { workbookId } = await choose(['Time Off']);
    const other = await createTestOrg(prisma, 'Other');
    orgIds.push(other.id);
    expect(await loadWorkbook(other.id, workbookId)).toEqual([]);
  });
});
