import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dashboardLayout: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db }));

import { POST } from '../route';

const layoutConfig = {
  widgets: [{ id: 'w1', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} }],
};

function post(body: unknown) {
  return POST(
    new NextRequest('http://localhost/api/dashboard/layout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
  db.dashboardLayout.findFirst.mockResolvedValue(null);
  db.dashboardLayout.create.mockImplementation(async ({ data }) => ({ id: 'new', ...data }));
  db.dashboardLayout.update.mockImplementation(async ({ where, data }) => ({ id: where.id, ...data }));
});

describe('POST /api/dashboard/layout', () => {
  it('creates the layout on first save when the canvas sends id: null', async () => {
    const res = await post({ layoutConfig, id: null });
    expect(res.status).toBe(200);
    expect((await res.json()).layout.id).toBe('new');
    expect(db.dashboardLayout.create).toHaveBeenCalledOnce();
  });

  it('saves chart settings with the rest of the config, and refuses invalid ones', async () => {
    const card = (visual: unknown) => ({
      widgets: [{ ...layoutConfig.widgets[0], widgetType: 'custom-card', config: { metricKey: 'headcount-by-level', visual } }],
    });
    expect((await post({ layoutConfig: card({ chart: 'column', limit: 10 }) })).status).toBe(200);
    expect(db.dashboardLayout.create.mock.calls[0]![0].data.layoutConfig.widgets[0].config).toEqual({
      metricKey: 'headcount-by-level',
      visual: { chart: 'column', limit: 10 },
    });
    expect((await post({ layoutConfig: card({ chart: 'hologram' }) })).status).toBe(422);
    expect(db.dashboardLayout.create).toHaveBeenCalledOnce();
  });

  it('creates the layout when no id is sent', async () => {
    const res = await post({ layoutConfig });
    expect(res.status).toBe(200);
    expect(db.dashboardLayout.create).toHaveBeenCalledOnce();
  });

  it('updates a layout the organisation owns', async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({ organisationId: 'org1', createdByUserId: 'u1' });
    const res = await post({ layoutConfig, id: 'l1' });
    expect(res.status).toBe(200);
    expect(db.dashboardLayout.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'l1' } }),
    );
  });

  it("refuses another organisation's layout", async () => {
    db.dashboardLayout.findUnique.mockResolvedValue({ organisationId: 'org2', createdByUserId: 'x' });
    const res = await post({ layoutConfig, id: 'l1' });
    expect(res.status).toBe(404);
    expect(db.dashboardLayout.update).not.toHaveBeenCalled();
  });

  it('rejects a malformed widget', async () => {
    const res = await post({ layoutConfig: { widgets: [{ id: 'w1' }] } });
    expect(res.status).toBe(422);
  });
});
