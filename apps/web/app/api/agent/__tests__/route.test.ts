import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, runAgent, proposeVersion, applyVersion, getAutonomy, isFeatureEnabled } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dashboardLayout: { findUnique: vi.fn() },
  },
  runAgent: vi.fn(),
  proposeVersion: vi.fn(),
  applyVersion: vi.fn(),
  getAutonomy: vi.fn(),
  isFeatureEnabled: vi.fn(),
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
  // The real rule: removals, metrics and reports always wait for review.
  autoApplyIds: (level: string, items: Array<{ id: string; kind: string }>) =>
    level === 'AUTO_WITH_UNDO' || level === 'SCHEDULED'
      ? items.filter((i) => !['remove', 'propose_metric', 'schedule_report'].includes(i.kind)).map((i) => i.id)
      : [],
  createOrgRedactor: async () => ({}),
  VersionError: class extends Error {},
}));
vi.mock('@platform/ai', () => ({
  getAIClient: () => ({
    client: {},
    provider: { name: 'groq', defaultModel: 'm' },
  }),
  parseAIError: (e: Error) => e,
  AIRateLimitError: class extends Error {},
}));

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

  it('reports a failed run as an error event', async () => {
    runAgent.mockRejectedValue(new Error('boom'));
    const evs = await events(await post({ prompt: 'Add a card' }));
    expect(evs.map((e) => e.type)).toEqual(['error', 'done']);
  });
});
