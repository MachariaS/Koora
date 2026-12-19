import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, executeMetric, create, explainPoint } = vi.hoisted(() => ({
  explainPoint: vi.fn(),
  db: { user: { findUnique: vi.fn() }, dashboardLayout: { findFirst: vi.fn() } },
  executeMetric: vi.fn(),
  create: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/agent', () => ({ canEdit: () => true, explainPoint, pointPrompt: (title: string) => `About ${title}` }));
vi.mock('@/lib/agent/session', () => ({ viewerForbidden: vi.fn() }));
vi.mock('@koora/analytics', async () => {
  const actual = await vi.importActual<typeof import('@koora/analytics')>('@koora/analytics');
  return { ...actual, executeMetric, getHeadcount: async () => 50, getMetricFields: async () => actual.METRIC_FIELDS };
});
vi.mock('@platform/ai', () => ({
  getAIClient: () => ({ client: { chat: { completions: { create } } }, provider: { name: 'test', defaultModel: 'm' } }),
  logPrompt: vi.fn(),
  parseAIError: (e: unknown) => e,
  AIRateLimitError: class extends Error {},
  AIAuthError: class extends Error {},
}));
vi.mock('@/lib/ai/privacy', () => ({
  createOrgRedactor: async () => ({ redactMessages: (m: unknown) => m, restore: (s: string) => s }),
}));

import { POST } from '../route';

const filters = { from: '2026-01-01', to: '2026-03-31', departments: ['Sales', 'Marketing'] };
const explain = (body: object) =>
  POST(new NextRequest('http://localhost/api/insights', { method: 'POST', body: JSON.stringify({ type: 'explain', cardId: 'c1', ...body }) }));
const layoutWith = (config: object) =>
  db.dashboardLayout.findFirst.mockResolvedValue({ layoutConfig: { widgets: [{ id: 'c1', widgetType: 'custom-card', config }] } });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
  executeMetric.mockResolvedValue({ value: 3, formattedValue: '3' });
  create.mockResolvedValue({ choices: [{ message: { content: 'Looks typical.' } }] });
});

describe('POST /api/insights (explain)', () => {
  it('explains the number the dashboard filters give', async () => {
    layoutWith({ metricKey: 'recent-hires-30d' });
    expect((await explain({ filters })).status).toBe(200);
    for (const call of executeMetric.mock.calls) {
      expect(call[0]).toBe('org1');
      expect(call[4]).toEqual({
        from: new Date('2026-01-01T00:00:00Z'),
        to: new Date('2026-03-31T23:59:59.999Z'),
        departments: ['Sales', 'Marketing'],
      });
    }
    const prompt = create.mock.calls[0][0].messages[0].content;
    expect(prompt).toContain('Period shown: 2026-01-01 to 2026-03-31');
    expect(prompt).toContain('Only these departments: Sales, Marketing');
  });

  it('leaves the filters out for a card that ignores them', async () => {
    layoutWith({ metricKey: 'recent-hires-30d', ignoreFilters: true });
    expect((await explain({ filters })).status).toBe(200);
    expect(executeMetric.mock.calls[0][4]).toBeUndefined();
    expect(create.mock.calls[0][0].messages[0].content).not.toContain('Only these departments');
  });

  it('refuses malformed filters', async () => {
    layoutWith({ metricKey: 'recent-hires-30d' });
    expect((await explain({ filters: { ...filters, from: 'soon' } })).status).toBeGreaterThanOrEqual(400);
    expect(executeMetric).not.toHaveBeenCalled();
  });
});

describe('POST /api/insights (explain one point)', () => {
  const point = { label: 'Sales', current: 3, previous: 1 };
  beforeEach(() => explainPoint.mockResolvedValue({ ok: true, explanation: point }));

  it("explains the point in the caller's organisation, under the dashboard filters", async () => {
    layoutWith({ metricKey: 'recent-hires-30d' });
    const res = await explain({ filters, point: 'Sales' });
    expect(await res.json()).toEqual({ point, explanation: 'Looks typical.' });
    expect(explainPoint.mock.calls[0]![0]).toBe('org1');
    expect(explainPoint.mock.calls[0]![2]).toBe('Sales');
    expect(explainPoint.mock.calls[0]![4]).toMatchObject({ departments: ['Sales', 'Marketing'] });
    expect(db.dashboardLayout.findFirst.mock.calls[0]![0].where.organisationId).toBe('org1');
  });

  it('leaves the filters out for a card that ignores them', async () => {
    layoutWith({ metricKey: 'recent-hires-30d', ignoreFilters: true });
    await explain({ filters, point: 'Sales' });
    expect(explainPoint.mock.calls[0]![4]).toBeUndefined();
  });

  it('still gives the numbers when the AI fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    layoutWith({ metricKey: 'recent-hires-30d' });
    create.mockRejectedValue(new Error('down'));
    const res = await explain({ point: 'Sales' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ point, explanation: '' });
  });

  it('says why a point cannot be compared, without asking the AI', async () => {
    layoutWith({ metricKey: 'recent-hires-30d' });
    explainPoint.mockResolvedValue({ ok: false, error: 'No date field.' });
    const res = await explain({ point: 'Sales' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'No date field.' });
    expect(create).not.toHaveBeenCalled();
  });
});
