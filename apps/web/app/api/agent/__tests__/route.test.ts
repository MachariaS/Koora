import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, runAgent, proposeVersion, applyVersion, getAutonomy, isFeatureEnabled, getVersion, rejectVersion } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dashboardLayout: { findUnique: vi.fn() },
  },
  runAgent: vi.fn(),
  proposeVersion: vi.fn(),
  applyVersion: vi.fn(),
  getAutonomy: vi.fn(),
  isFeatureEnabled: vi.fn(),
  getVersion: vi.fn(),
  rejectVersion: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'clerk_1' }),
}));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));
vi.mock('@koora/agent', async () => ({
  // The real role rules (O3).
  canEdit: (await vi.importActual<typeof import('@koora/agent')>('@koora/agent')).canEdit,
  runAgent,
  proposeVersion,
  applyVersion,
  getAutonomy,
  isFeatureEnabled,
  getVersion,
  rejectVersion,
  // The real rule: removals, metrics and reports always wait for review.
  autoApplyIds: (level: string, items: Array<{ id: string; kind: string }>) =>
    level === 'AUTO_WITH_UNDO' || level === 'SCHEDULED'
      ? items.filter((i) => !['remove', 'propose_metric', 'schedule_report'].includes(i.kind)).map((i) => i.id)
      : [],
  createOrgRedactor: async () => ({}),
  VersionError: (await vi.importActual<typeof import('@koora/agent')>('@koora/agent')).VersionError,
}));
vi.mock('@platform/ai', () => ({
  getAIClient: () => ({
    client: {},
    provider: { name: 'groq', defaultModel: 'm' },
  }),
  parseAIError: (e: Error) => e,
  AIRateLimitError: class extends Error {},
}));

import { VersionError } from '@koora/agent';
import { POST } from '../route';

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

async function events(res: Response) {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)));
}

const widget = {
  id: 'w1',
  widgetType: 'kpi-headcount',
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  config: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  isFeatureEnabled.mockResolvedValue(true);
  db.user.findUnique.mockResolvedValue({
    id: 'u1',
    organisationId: 'org1',
    role: 'MEMBER',
  });
  getAutonomy.mockResolvedValue({ level: 'ASK_FIRST' });
  proposeVersion.mockImplementation(async (p) => ({
    id: 'v1',
    status: 'PROPOSED',
    items: p.items,
    pendingItemIds: p.items.map((i: { id: string }) => i.id),
  }));
  runAgent.mockImplementation(async (params) => {
    params.onToolCall({ name: 'add_widget', args: {}, result: {} });
    return {
      message: 'Added a hires card.',
      items: [{ id: 'add:x', kind: 'add', widget }],
      layoutBefore: { widgets: [] },
      layoutAfter: { widgets: [widget] },
      calls: [{ name: 'add_widget', args: { secret: 1 }, result: {} }],
      steps: 2,
      tokensUsed: 100,
      stopReason: 'done',
    };
  });
});

describe('POST /api/agent', () => {
  it('refuses when the agent is turned off for the organisation (O5)', async () => {
    isFeatureEnabled.mockResolvedValue(false);
    const res = await post({ prompt: 'Add a headcount chart' });
    expect(res.status).toBe(403);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('rejects an empty prompt', async () => {
    const res = await post({ prompt: '  ' });
    expect(res.status).toBe(422);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('streams tool steps and the result, without raw tool calls', async () => {
    const res = await post({
      prompt: 'Build a recruitment dashboard',
      widgets: [],
    });
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    const evs = await events(res);
    expect(evs.map((e) => e.type)).toEqual(['step', 'result', 'done']);
    expect(evs[1].result.version.id).toBe('v1');
    expect(evs[1].result.version.items).toHaveLength(1);
    expect(evs[1].result.toolCalls).toBe(1);
    expect(evs[1].result.calls).toBeUndefined();
    expect(runAgent.mock.calls[0][0].organisationId).toBe('org1');
    expect(proposeVersion.mock.calls[0][0]).toMatchObject({
      organisationId: 'org1',
      userId: 'u1',
      prompt: 'Build a recruitment dashboard',
    });
  });

  it("refuses another organisation's layout", async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({
      organisationId: 'org2',
      name: 'X',
      layoutConfig: {},
    });
    const res = await post({ prompt: 'Add a card', layoutId: 'l2' });
    expect(res.status).toBe(404);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('uses the saved layout when the canvas sends no widgets', async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({
      organisationId: 'org1',
      name: 'Hiring',
      layoutConfig: { widgets: [widget] },
    });
    await events(await post({ prompt: 'Tidy this', layoutId: 'l1' }));
    const params = runAgent.mock.calls[0][0];
    expect(params.layout.widgets).toEqual([widget]);
    expect(params.layoutName).toBe('Hiring');
  });

  it('waits for review at Ask first', async () => {
    const evs = await events(await post({ prompt: 'Add a card', widgets: [] }));
    expect(evs[1].result.autonomy).toBe('ASK_FIRST');
    expect(evs[1].result.autoApplied).toBeUndefined();
    expect(applyVersion).not.toHaveBeenCalled();
  });

  it('applies only safe changes at Auto with undo', async () => {
    getAutonomy.mockResolvedValue({ level: 'AUTO_WITH_UNDO' });
    runAgent.mockResolvedValueOnce({
      message: 'Swapped a card.',
      items: [
        { id: 'add:x', kind: 'add', widget },
        { id: 'remove:w1', kind: 'remove', widget },
      ],
      calls: [],
      steps: 1,
      tokensUsed: 10,
      stopReason: 'done',
    });
    applyVersion.mockResolvedValue({
      version: { id: 'v1', status: 'PARTIAL', pendingItemIds: ['remove:w1'] },
      layout: { id: 'l1', name: 'Main', layoutConfig: { widgets: [] } },
      created: false,
    });
    const evs = await events(await post({ prompt: 'Swap it', widgets: [widget] }));
    expect(applyVersion.mock.calls[0][0]).toMatchObject({
      organisationId: 'org1',
      versionId: 'v1',
      itemIds: ['add:x'],
    });
    const result = evs.find((e) => e.type === 'result').result;
    expect(result.autoApplied.layout.id).toBe('l1');
    expect(result.version.pendingItemIds).toEqual(['remove:w1']);
  });

  describe('carrying on from a preview (D3.1)', () => {
    const add = { id: 'add:x', kind: 'add', widget };
    const metric = { id: 'metric:m', kind: 'propose_metric' };
    const old = { id: 'v0', layoutId: 'l1', newDashboardName: null, items: [add, metric], pendingItemIds: ['add:x', 'metric:m'] };

    beforeEach(() => {
      db.dashboardLayout.findUnique.mockResolvedValue({ organisationId: 'org1', name: 'Main', layoutConfig: { widgets: [] } });
      getVersion.mockResolvedValue(old);
      rejectVersion.mockResolvedValue({});
    });
    const follow = (itemIds: string[]) => post({ prompt: 'Make it monthly', layoutId: 'l1', focusWidgetId: 'w1', pending: { versionId: 'v0', itemIds } });

    it('hands the agent the selected changes from the stored proposal, then closes it', async () => {
      await events(await follow(['add:x', 'made-up']));
      expect(getVersion).toHaveBeenCalledWith('org1', 'v0');
      expect(runAgent.mock.calls[0][0]).toMatchObject({ pending: { items: [add] }, focusWidgetId: 'w1' });
      expect(rejectVersion).toHaveBeenCalledWith('org1', 'v0');
      expect(rejectVersion.mock.invocationCallOrder[0]).toBeGreaterThan(proposeVersion.mock.invocationCallOrder[0]!);
    });

    it('leaves out changes that were applied already', async () => {
      getVersion.mockResolvedValue({ ...old, pendingItemIds: ['metric:m'] });
      await events(await follow(['add:x', 'metric:m']));
      expect(runAgent.mock.calls[0][0].pending).toEqual({ items: [metric] });
    });

    it('carries a new dashboard’s name until the dashboard exists', async () => {
      getVersion.mockResolvedValue({ ...old, layoutId: null, newDashboardName: 'Board pack' });
      await events(await follow(['add:x']));
      expect(runAgent.mock.calls[0][0].pending.newDashboardName).toBe('Board pack');
      getVersion.mockResolvedValue({ ...old, newDashboardName: 'Board pack' });
      await events(await follow(['add:x']));
      expect(runAgent.mock.calls[1][0].pending.newDashboardName).toBeUndefined();
    });

    it('refuses another organisation’s proposal and another dashboard’s', async () => {
      getVersion.mockRejectedValueOnce(new VersionError('Not found', 404));
      expect((await follow(['add:x'])).status).toBe(404);
      getVersion.mockResolvedValueOnce({ ...old, layoutId: 'l9' });
      expect((await follow(['add:x'])).status).toBe(409);
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('keeps the old proposal open when the run fails, and does not fail when it is closed already', async () => {
      runAgent.mockRejectedValueOnce(new Error('boom'));
      await events(await follow(['add:x']));
      expect(rejectVersion).not.toHaveBeenCalled();
      rejectVersion.mockRejectedValueOnce(new VersionError('closed', 409));
      expect((await events(await follow(['add:x']))).map((e) => e.type)).toEqual(['step', 'result', 'done']);
    });
  });

  it('reports a failed run as an error event', async () => {
    runAgent.mockRejectedValue(new Error('boom'));
    const evs = await events(await post({ prompt: 'Add a card' }));
    expect(evs.map((e) => e.type)).toEqual(['error', 'done']);
  });
});
