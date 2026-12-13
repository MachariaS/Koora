import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import type { ChangeItem } from '../layout';
import { applyVersion, getVersion, proposeVersion, undoVersion } from '../versions';
import { listOrgMetrics, loadApprovedMetrics, metricKeyFor, setOrgMetricArchived } from '../registry';

const HIRES_30 = {
  field: 'employee.count',
  aggregation: 'count' as const,
  filters: [],
  rateFilters: [],
  dateField: 'employee.startDate',
  dateWindow: 'last_30' as const,
};

const proposal = (id: string, name: string, config: unknown = HIRES_30): ChangeItem => ({
  id,
  kind: 'propose_metric',
  metric: {
    name,
    description: 'People who started in the last 30 days',
    config: config as never,
    fieldsUsed: ['employee.count', 'employee.startDate'],
  },
});

describe('metricKeyFor', () => {
  it('makes a prefixed slug', () => {
    expect(metricKeyFor('Engineering hires (30d)')).toBe('org-engineering-hires-30d');
    expect(metricKeyFor('!!!')).toBe('org-metric');
  });
});

describe.skipIf(!hasTestDatabase)('metric registry', () => {
  let orgId: string;
  let otherOrgId: string;
  let userId: string;
  let layoutId: string;

  async function propose(items: ChangeItem[], organisationId = orgId) {
    return proposeVersion({ organisationId, userId, layoutId, prompt: 'Track recent hires', message: '', items });
  }

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Registry')).id;
    otherOrgId = (await createTestOrg(prisma, 'Other')).id;
    const tag = randomUUID().slice(0, 8);
    userId = (
      await prisma.user.create({ data: { clerkId: `r-${tag}`, email: `r-${tag}@test.koora`, organisationId: orgId } })
    ).id;
    layoutId = (
      await prisma.dashboardLayout.create({
        data: { organisationId: orgId, createdByUserId: userId, name: 'Main', layoutConfig: { widgets: [] } },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [orgId, otherOrgId]) if (id) await deleteTestOrg(prisma, id);
    if (userId) await prisma.user.delete({ where: { id: userId } });
  });

  it('saves a proposed metric only after approval, and undo archives it', async () => {
    const version = await propose([proposal('metric:1', 'Recent hires')]);
    expect(version.items[0]!.applicable).toBe(true);
    expect(await loadApprovedMetrics(orgId)).toEqual([]);

    // Members cannot approve it (F3.6).
    await expect(applyVersion({ organisationId: orgId, userId, versionId: version.id, canManage: false })).rejects.toMatchObject({ status: 403 });
    expect(await loadApprovedMetrics(orgId)).toEqual([]);

    await applyVersion({ organisationId: orgId, userId, versionId: version.id });
    const approved = await loadApprovedMetrics(orgId);
    expect(approved).toEqual([
      expect.objectContaining({ key: 'org-recent-hires', name: 'Recent hires', config: expect.objectContaining({ field: 'employee.count' }) }),
    ]);
    const [row] = await listOrgMetrics(orgId);
    expect(row).toMatchObject({ versionId: version.id, archived: false, fieldsUsed: ['employee.count', 'employee.startDate'] });

    await expect(undoVersion({ organisationId: orgId, userId, versionId: version.id, canManage: false })).rejects.toMatchObject({ status: 403 });
    await undoVersion({ organisationId: orgId, userId, versionId: version.id });
    expect(await loadApprovedMetrics(orgId)).toEqual([]);
    expect(await listOrgMetrics(orgId, { includeArchived: true })).toEqual([expect.objectContaining({ archived: true })]);
  });

  it('gives a second metric with the same name its own key', async () => {
    const version = await propose([proposal('metric:2', 'Recent hires')]);
    await applyVersion({ organisationId: orgId, userId, versionId: version.id });
    const keys = (await listOrgMetrics(orgId, { includeArchived: true })).map((m) => m.key).sort();
    expect(keys).toEqual(['org-recent-hires', 'org-recent-hires-2']);
  });

  it('checks the metric again on approval and saves nothing when it no longer runs', async () => {
    const version = await propose([proposal('metric:bad', 'Broken', { ...HIRES_30, field: 'employee.salary' })]);
    await expect(applyVersion({ organisationId: orgId, userId, versionId: version.id })).rejects.toThrow(/not valid/);
    expect((await getVersion(orgId, version.id)).status).toBe('PROPOSED');
    expect((await listOrgMetrics(orgId, { includeArchived: true })).some((m) => m.name === 'Broken')).toBe(false);
  });

  it('archives and restores a metric', async () => {
    const active = (await listOrgMetrics(orgId))[0]!;
    expect((await setOrgMetricArchived(orgId, active.id, true)).archived).toBe(true);
    expect((await setOrgMetricArchived(orgId, active.id, false)).archived).toBe(false);
  });

  it('keeps each organisation’s registry to itself', async () => {
    const mine = (await listOrgMetrics(orgId, { includeArchived: true }))[0]!;
    expect(await loadApprovedMetrics(otherOrgId)).toEqual([]);
    expect(await listOrgMetrics(otherOrgId, { includeArchived: true })).toEqual([]);
    await expect(setOrgMetricArchived(otherOrgId, mine.id, true)).rejects.toMatchObject({ status: 404 });
  });
});
