// A new organisation, from the sign-up wizard to its own numbers (F6): the real
// wizard, upload, column check, import, dashboard page and invitation. Only
// signing in, file storage, the queue, email and the AI are faked.
import { randomUUID } from 'node:crypto';
import type { ReactElement } from 'react';
import type { Job } from 'bullmq';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const signedIn = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => signedIn, currentUser: async () => null }));
vi.mock('@/lib/email', async () => ({
  ...(await vi.importActual<object>('@/lib/email')),
  emailConfigured: () => false,
  sendEmail: async () => ({ sent: false, reason: 'not configured' }),
}));
const files = vi.hoisted(() => new Map<string, Buffer>());
vi.mock('@koora/storage', async () => ({
  ...(await vi.importActual<object>('@koora/storage')),
  saveImportFile: async (name: string, contents: Buffer) => (files.set(name, contents), name),
  readImportFile: async (key: string) => files.get(key),
}));
const jobs = vi.hoisted(() => [] as { name: string; data: Record<string, string> }[]);
vi.mock('@/lib/queues', async () =>
  (await import('@/lib/testing/queueMock')).queueMock(() => ({ add: (name: string, data: Record<string, string>) => (jobs.push({ name, data }), { id: 'j1' }) })),
);
vi.mock('../../../worker/src/lib/ai/columnMapper', () => ({ suggestColumnMappings: vi.fn(async () => []) }));
vi.mock('../../../worker/src/lib/ai/datasetAdvisor', () => ({ adviseDataset: vi.fn(async () => null) }));
// The page's own work is checked here; its cards are drawn in the browser.
vi.mock('@/components/dashboard/DashboardShell', () => ({ DashboardShell: () => null }));

import { prisma } from '@koora/db';
import { createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { parseImportProcessor } from '../../../worker/src/jobs/parseImport';
import { processImportProcessor } from '../../../worker/src/jobs/processImport';
import DashboardPage from '../../app/(app)/dashboard/page';
import { POST as confirmColumns } from '../../app/api/imports/[id]/confirm/route';
import { POST as upload } from '../../app/api/imports/upload/route';
import { POST as finishWizard } from '../../app/api/onboarding/route';
import { GET as readSetup } from '../../app/api/setup/route';
import { POST as invite } from '../../app/api/team/route';
import { loadActivation, msToFirstDashboard } from '../activation';
import type { SetupView } from '../setup';

const json = (body: unknown) => new NextRequest('http://localhost/api/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Twelve people, three of them without a start date. */
const STAFF = [
  'Employee ID,Full Name,Email,Department,Job Title,Start Date',
  ...Array.from({ length: 12 }, (_, i) => `E${i},Person ${i},p${i}@acme.test,${i % 2 ? 'Sales' : 'Engineering'},Analyst,${i < 3 ? '' : '2026-02-01'}`),
].join('\n');

describe.skipIf(!hasTestDatabase)('from sign-up to your own numbers (F6)', { timeout: 60_000 }, () => {
  let orgId: string;
  const clerkId = `test-${randomUUID()}`;

  /** The checklist the dashboard page hands over, as the signed-in person opens it. */
  async function open(userId = clerkId): Promise<SetupView | null> {
    signedIn.userId = userId;
    const page = (await DashboardPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactElement<{ setup: SetupView | null }> }>;
    return page.props.children.props.setup;
  }
  /** What a dashboard already on screen learns when it asks again. */
  const askAgain = async () => ((await (await readSetup(new NextRequest('http://localhost/api/setup'))).json()) as { setup: SetupView }).setup;
  const ticks = (view: SetupView | null) => view?.steps.map((s) => s.done);
  const step = (view: SetupView | null, key: string) => view!.steps.find((s) => s.key === key)!;
  async function work() {
    for (const { name, data } of jobs.splice(0)) {
      if (name === 'parse-import') await parseImportProcessor({ data } as unknown as Job<Parameters<typeof parseImportProcessor>[0]['data']>);
      else if (name === 'process-import') await processImportProcessor({ data } as unknown as Job<Parameters<typeof processImportProcessor>[0]['data']>);
      else throw new Error(`No worker for ${name}`);
    }
  }

  beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await prisma.user.create({ data: { clerkId, email: `${clerkId}@acme.test` } });
    signedIn.userId = clerkId;
    const res = await finishWizard(json({ organisation: { name: 'Acme', industry: 'Technology', sizeBand: 'S1_50', countries: ['KE'], locations: [] }, context: { goals: ['HEADCOUNT'] } }));
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    orgId = (await prisma.user.findUniqueOrThrow({ where: { clerkId } })).organisationId!;
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
    await prisma.user.deleteMany({ where: { clerkId } });
  });

  it('leads from an empty organisation to a dashboard with its own data, one step at a time', async () => {
    // 1. Just signed up: the dashboard has cards, and nothing to show in them.
    let view = await open();
    expect(ticks(view)).toEqual([false, false, false, false]);
    expect(step(view, 'connect').link!.href).toBe('/data-sources');

    // 2. A file is uploaded, and the step after it follows along.
    const form = new FormData();
    form.append('file', new File([STAFF], 'staff.csv', { type: 'text/csv' }));
    const uploaded = await upload(new NextRequest('http://localhost/api/imports/upload', { method: 'POST', body: form }));
    const { importRunId } = (await uploaded.json()) as { importRunId: string };
    view = await open();
    expect(ticks(view)).toEqual([true, false, false, false]);
    expect([view!.working, step(view, 'columns').note]).toEqual([true, 'Koora is reading staff.csv.']);

    await work();
    view = await askAgain();
    expect([view!.working, step(view, 'columns').note]).toEqual([false, 'staff.csv is ready for you to check.']);
    expect(step(view, 'columns').link!.href).toBe(`/imports/${importRunId}/map`);

    // 3. The suggested columns are confirmed as they are, and the rows come in.
    const { dataSourceId } = await prisma.importRun.findUniqueOrThrow({ where: { id: importRunId } });
    const suggested = await prisma.fieldMapping.findMany({ where: { dataSourceId } });
    expect(suggested.every((m) => m.canonicalField)).toBe(true);
    const confirmed = await confirmColumns(json({ mappings: suggested.map((m) => ({ fieldMappingId: m.id, canonicalField: m.canonicalField })) }), { params: Promise.resolve({ id: importRunId }) });
    expect(confirmed.status).toBe(200);
    await work();

    // A dashboard that was open all along still shows its empty cards, so it is not ticked there.
    view = await askAgain();
    expect(ticks(view)).toEqual([true, true, false, false]);
    expect(step(view, 'numbers')).toMatchObject({ note: 'Your data is in.', link: { label: 'Show my numbers', href: '/dashboard' } });

    // 4. Opened again, it shows their numbers, and names what is wrong with them.
    view = await open();
    expect(ticks(view)).toEqual([true, true, true, false]);
    expect(step(view, 'numbers').problem).toEqual({
      text: '3 people have no start date, so they are left out of headcount.',
      link: { label: 'Fix it', href: '/data-quality' },
    });
    const activation = (await loadActivation(prisma)).find((o) => o.organisationId === orgId)!;
    expect(msToFirstDashboard(activation.reached)).toBeGreaterThan(0);

    // 5. Nobody else is shown it, and it goes once a colleague is invited.
    for (const role of ['MEMBER', 'VIEWER'] as const) {
      const colleague = await createTestUser(prisma, { organisationId: orgId, role });
      expect(await open(colleague.clerkId)).toBeNull();
      await prisma.membership.deleteMany({ where: { userId: colleague.id } });
    }
    expect(ticks(await open())).toEqual([true, true, true, false]);
    expect((await invite(json({ email: 'ann@acme.test', role: 'MEMBER' }))).status).toBe(201);
    expect(await open()).toBeNull();
  });
});
