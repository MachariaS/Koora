import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() } },
  analytics: { describeMetricSource: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
// The metric registry reads the shared dimension list (F3.3) when it loads.
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {} }));
vi.mock('@koora/analytics', async () => {
  const actual = await vi.importActual<typeof import('@koora/analytics')>('@koora/analytics');
  return {
    ...analytics,
    MetricSourceError: actual.MetricSourceError,
    metricSourceRequestSchema: actual.metricSourceRequestSchema,
    accessForRole: actual.accessForRole,
  };
});

import { GET } from '../route';
import { MetricSourceError } from '@koora/analytics';

const get = (qs: string) => GET(new NextRequest(`http://localhost/api/analytics/source?${qs}`));

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
  analytics.describeMetricSource.mockResolvedValue({ title: 'Hires' });
});

describe('GET /api/analytics/source', () => {
  it('describes a KPI for the caller’s own organisation', async () => {
    const res = await get('widgetType=kpi-hires&from=2026-09-01&to=2026-11-30&department=Sales&department=Marketing');
    expect(res.status).toBe(200);
    const [org, req] = analytics.describeMetricSource.mock.calls[0];
    expect(org).toBe('org1');
    expect(req).toMatchObject({ kind: 'builtin', metric: 'hires', departments: ['Sales', 'Marketing'] });
    expect(req.from).toEqual(new Date('2026-09-01T00:00:00Z'));
    // The last day is included.
    expect(req.to).toEqual(new Date('2026-11-30T23:59:59.999Z'));
  });

  it('passes a custom card config through', async () => {
    const config = { field: 'employee.count', aggregation: 'count' };
    await get(`widgetType=custom-card&title=Mine&metricConfig=${encodeURIComponent(JSON.stringify(config))}`);
    expect(analytics.describeMetricSource.mock.calls[0][1]).toMatchObject({ kind: 'custom', config, title: 'Mine' });
  });

  it('rejects widgets without a number and bad JSON', async () => {
    expect((await get('widgetType=chart-headcount-trend')).status).toBe(400);
    expect((await get('widgetType=custom-card&metricConfig={bad')).status).toBe(400);
    expect(analytics.describeMetricSource).not.toHaveBeenCalled();
  });

  it('turns an invalid config into a 400', async () => {
    analytics.describeMetricSource.mockRejectedValue(new MetricSourceError('Unknown field: employee.salary'));
    const res = await get('widgetType=custom-card&metricKey=x');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unknown field: employee.salary' });
  });

  it('needs an organisation', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: null });
    expect((await get('widgetType=kpi-hires')).status).toBe(400);
  });
});
