// The people tabs of the sample workbook, from a real import to the dashboards
// Koora makes of them (F5). Only the reading of the tabs, the AI and the
// signing in are faked.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import { NextRequest } from 'next/server';

const sheets = vi.hoisted(() => ({ tabs: {} as Record<string, Record<string, string>[]> }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  readSourceRows: vi.fn(async ({ credentials: { tab } }: { credentials: { tab: string } }) => {
    const rows = structuredClone(sheets.tabs[tab]!);
    return { columns: Object.keys(rows[0]!), rows };
  }),
}));
vi.mock('../../../worker/src/lib/ai/columnMapper', () => ({ suggestColumnMappings: vi.fn(async () => []) }));
vi.mock('../../../worker/src/lib/ai/datasetAdvisor', () => ({ adviseDataset: vi.fn(async () => null) }));
// The set-up file replaces this one everywhere; here the entries themselves are checked.
vi.unmock('@/lib/audit');
const signedIn = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => signedIn }));

import { FULL_ACCESS, MEMBER_ACCESS, executeMetric, getMetricFields, type DatasetPurposeView, type MetricConfig, type PurposeSetup } from '@koora/analytics';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { SAMPLE_TABS } from '@koora/db/src/testingSample';
import { importWorkbookProcessor } from '../../../worker/src/jobs/importWorkbook';
import { parseWorkbookProcessor } from '../../../worker/src/jobs/parseWorkbook';
import { GET, POST } from '../../app/api/card-sets/route';
import { POST as createLayout } from '../../app/api/dashboard/layouts/route';
import { claimTab, describeWorkbook, inKoora, loadWorkbook, tabsToImport } from '../workbooks';
import type { CardSetResult } from '../cardSets';
import { layoutConfigSchema } from '../validation';

const post = (body: object) => new NextRequest('http://localhost/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const get = (query = '') => new NextRequest(`http://localhost/api/card-sets${query}`);

describe.skipIf(!hasTestDatabase)('ready-made dashboards after an import (F5)', { timeout: 60_000 }, () => {
  let orgId: string;
  const people: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const setupOf = async (key: string) => ((await (await GET(get(`?dataset=${ids[key]}`))).json()) as { setup: PurposeSetup }).setup;
  const layoutOf = async (id: string) => layoutConfigSchema.parse((await prisma.dashboardLayout.findUniqueOrThrow({ where: { id } })).layoutConfig);
  /** Every custom card of a saved dashboard, as one person sees it. */
  async function cards(id: string, access = FULL_ACCESS) {
    const fields = await getMetricFields(orgId);
    const out: Record<string, Awaited<ReturnType<typeof executeMetric>>> = {};
    for (const w of (await layoutOf(id)).widgets.filter((x) => x.widgetType === 'custom-card')) {
      const { title, metricConfig } = w.config as { title?: string; metricConfig?: MetricConfig };
      out[title!] = await executeMetric(orgId, metricConfig!, fields, access);
    }
    return out;
  }

  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    sheets.tabs = Object.fromEntries(
      Object.entries(SAMPLE_TABS).map(([tab, [header, ...rows]]) => [tab, rows.map((row) => Object.fromEntries(header!.map((h, i) => [h, row[i] ?? ''])))]),
    );
    orgId = (await createTestOrg(prisma, 'Ready Cards Org')).id;
    for (const role of ['OWNER', 'MEMBER'] as const) people[role] = (await createTestUser(prisma, { organisationId: orgId, role })).clerkId;
    const owner = await prisma.user.findFirstOrThrow({ where: { clerkId: people.OWNER } });
    const workbookId = `wb-${orgId}`;
    for (const [position, tab] of Object.keys(SAMPLE_TABS).entries()) {
      const source = await prisma.dataSource.create({ data: { organisationId: orgId, name: tab, kind: 'GOOGLE_SHEETS', credentials: { tab } } });
      await prisma.importRun.create({
        data: { dataSourceId: source.id, status: 'QUEUED', metadata: { fileName: tab, sheet: true, workbook: workbookId, position, as: tab === 'Employees' ? 'people' : 'dataset' } },
      });
    }
    const data = { workbookId, organisationId: orgId, userId: owner.id };
    await parseWorkbookProcessor({ data } as Job<typeof data>, []);
    for (const run of tabsToImport(await loadWorkbook(orgId, workbookId), false)) await claimTab(run, { organisationId: orgId, userId: owner.id });
    await importWorkbookProcessor({ data } as Job<typeof data>, []);

    const tabs = describeWorkbook(await loadWorkbook(orgId, workbookId), await inKoora(orgId));
    expect(tabs.map((t) => [t.title, t.state, Boolean(t.datasetId)])).toEqual([
      ['Employees', 'done', false],
      ['Performance Reviews', 'done', true],
      ['Compensation', 'done', true],
      ['Time Off', 'done', true],
    ]);
    for (const t of tabs) if (t.datasetId) ids[t.title] = t.datasetId;
  }, 60_000);
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });

  it('closes pay to Members as it is imported, before anyone confirms anything', async () => {
    const defs = await prisma.fieldDefinition.findMany({ where: { organisationId: orgId, restricted: true }, select: { entity: true, key: true } });
    expect(defs).toEqual([{ entity: 'ds_compensation', key: 'amount' }]);
  });

  it('is for Owners and Admins only', async () => {
    signedIn.userId = people.MEMBER!;
    const body = { datasetId: ids.Compensation, purpose: 'other' };
    expect([(await GET(get())).status, (await GET(get(`?dataset=${ids.Compensation}`))).status, (await POST(post(body))).status]).toEqual([403, 403, 403]);
    signedIn.userId = people.OWNER!;
  });

  it('offers each dataset it recognises', async () => {
    signedIn.userId = people.OWNER!;
    const { datasets } = (await (await GET(get())).json()) as { datasets: DatasetPurposeView[] };
    expect(datasets.map((d) => [d.name, d.purpose, d.confirmed]).sort()).toEqual([
      ['Compensation', 'pay', false],
      ['Performance reviews', 'performance', false],
      ['Time off', 'leave', false],
    ]);
  });

  it('makes the performance dashboard with the figures the sample should give', async () => {
    const { purpose, roles } = await setupOf('Performance Reviews');
    const res = await POST(post({ datasetId: ids['Performance Reviews'], purpose, roles, dashboard: true }));
    expect(res.status).toBe(201);
    const made = (await res.json()) as CardSetResult;
    expect(made).toMatchObject({ dashboard: { name: 'Performance' }, leftOut: [], closed: [], people: { state: 'already' } });
    for (const access of [FULL_ACCESS, MEMBER_ACCESS]) {
      const shown = await cards(made.dashboard!.id, access);
      expect(shown['Average rating']!.formattedValue).toBe('2.95');
      expect(shown['Average rating']!.filterNotes![0]!.badge).toBe('2026 H1 · 41 reviews');
      expect(shown['Rated 2 or below']!.value).toBe(39.02);
      expect(shown['Average rating by department']!.breakdown!.find((b) => b.label === 'Engineering')!.value).toBe(2.64);
    }
    // Made again, it does not hide behind the first one's name.
    const again = (await (await POST(post({ datasetId: ids['Performance Reviews'], purpose, roles, dashboard: true }))).json()) as CardSetResult;
    expect(again.dashboard!.name).toBe('Performance 2');
  });

  it('makes a pay dashboard that only Owners and Admins can read', async () => {
    const { purpose, roles } = await setupOf('Compensation');
    const made = (await (await POST(post({ datasetId: ids.Compensation, purpose, roles, dashboard: true }))).json()) as CardSetResult;
    expect(made).toMatchObject({ dashboard: { name: 'Pay (KES)' }, leftOut: [], closed: [] });
    const owner = await cards(made.dashboard!.id);
    expect(owner['Average pay (KES, monthly)']!.value).toBe(225_000);
    const member = Object.values(await cards(made.dashboard!.id, MEMBER_ACCESS));
    expect(member).toHaveLength(5);
    for (const card of member) expect([card.value, card.breakdown, Boolean(card.error)]).toEqual([null, undefined, true]);
  });

  it('saves the columns without a dashboard, and makes the leave one when asked', async () => {
    const { purpose, roles } = await setupOf('Time Off');
    const before = await prisma.dashboardLayout.count({ where: { organisationId: orgId } });
    const saved = await POST(post({ datasetId: ids['Time Off'], purpose, roles, dashboard: false }));
    expect([saved.status, ((await saved.json()) as CardSetResult).dashboard]).toEqual([200, null]);
    expect(await prisma.dashboardLayout.count({ where: { organisationId: orgId } })).toBe(before);
    const made = (await (await POST(post({ datasetId: ids['Time Off'], purpose, roles, dashboard: true }))).json()) as CardSetResult;
    expect((await cards(made.dashboard!.id))['Days of leave']!.value).toBe(542);
  });

  it('follows people from hire to performance, with pay only for someone who may see it', async () => {
    const make = async () => (await (await createLayout(post({ name: 'People journey', template: 'hire-to-performance' }))).json()) as { layout: { id: string }; leftOut: { needs: string }[] };
    const owner = await make();
    expect(owner.leftOut.map((l) => l.needs)).toEqual(['your jobs', 'your offers', 'your applications']);
    const shown = await cards(owner.layout.id);
    expect(Object.keys(shown)).toEqual(['Average rating by year hired', 'Average rating by department', 'Average pay change by year', 'Days of leave by month']);
    for (const [title, card] of Object.entries(shown)) expect([card.error, card.breakdown!.length > 0], title).toEqual([undefined, true]);

    signedIn.userId = people.MEMBER!;
    const member = await make();
    signedIn.userId = people.OWNER!;
    expect(JSON.stringify([await layoutOf(member.layout.id), member.leftOut])).not.toMatch(/pay/i);
  });

  it('records who set what, and refuses what it does not know', async () => {
    const events = await prisma.auditEvent.findMany({ where: { organisationId: orgId }, select: { action: true } });
    const count = (action: string) => events.filter((e) => e.action === action).length;
    expect([count('dataset.purpose'), count('dashboard.create')]).toEqual([5, 6]);
    expect((await POST(post({ datasetId: ids['Time Off'], purpose: 'bonuses', roles: { columns: {} }, dashboard: true }))).status).toBe(422);
    expect((await POST(post({ datasetId: 'someone-elses', purpose: 'other' }))).status).toBe(404);
    expect((await createLayout(post({ name: 'Neither' }))).status).toBe(422);
  });

  it('stops offering a dataset that is none of these', async () => {
    expect((await POST(post({ datasetId: ids['Time Off'], purpose: 'other' }))).status).toBe(200);
    const { datasets } = (await (await GET(get())).json()) as { datasets: DatasetPurposeView[] };
    expect(datasets.find((d) => d.id === ids['Time Off'])).toMatchObject({ purpose: null, setAside: true });
  });
});
