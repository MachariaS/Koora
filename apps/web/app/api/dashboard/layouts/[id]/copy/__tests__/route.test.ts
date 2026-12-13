import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, memberships } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dashboardLayout: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    membership: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  // The caller's memberships: org1 (active), org2 and org3 managed, org4 as a Member.
  memberships: [
    { organisationId: 'org1', role: 'ADMIN', name: 'Agency' },
    { organisationId: 'org2', role: 'OWNER', name: 'Client A' },
    { organisationId: 'org3', role: 'ADMIN', name: 'Client B' },
    { organisationId: 'org4', role: 'MEMBER', name: 'Client C' },
  ],
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));

import { DELETE, POST } from '../route';
import { organisationSpecificWidgets } from '@/lib/workspaces';

const ctx = { params: Promise.resolve({ id: 'lay1' }) };
const req = (method: string, body: unknown) =>
  new NextRequest('http://localhost/api/dashboard/layouts/lay1/copy', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const WIDGETS = [
  { id: 'w1', widgetType: 'kpi-headcount', config: { title: 'Headcount' } },
  { id: 'w2', widgetType: 'custom-metric', config: { title: 'Visits', metricConfig: { field: 'cf_visits', groupBy: 'employee.department' } } },
];

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'ADMIN' });
  db.dashboardLayout.findUnique.mockResolvedValue({ id: 'lay1', organisationId: 'org1', name: 'Board pack', layoutConfig: { widgets: WIDGETS } });
  db.membership.findMany.mockImplementation(
    async ({ where }: { where: { userId: string; organisationId: { in: string[] }; role: { in: string[] } } }) =>
      memberships
        .filter((m) => where.userId === 'u1' && where.organisationId.in.includes(m.organisationId) && where.role.in.includes(m.role))
        .map((m) => ({ organisationId: m.organisationId, organisation: { name: m.name } })),
  );
  db.dashboardLayout.create.mockImplementation(async ({ data }: { data: { organisationId: string } }) => ({
    id: `copy-${data.organisationId}`,
    organisationId: data.organisationId,
  }));
  db.$transaction.mockImplementation(async (ops: Promise<unknown>[]) => Promise.all(ops));
});

describe('POST /api/dashboard/layouts/[id]/copy (F4.2)', () => {
  it('copies to each organisation the caller manages, as its default, and flags organisation-specific cards', async () => {
    const res = await POST(req('POST', { organisationIds: ['org2', 'org3', 'org2', 'org1'] }), ctx);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      copies: [
        { layoutId: 'copy-org2', organisationId: 'org2', organisationName: 'Client A' },
        { layoutId: 'copy-org3', organisationId: 'org3', organisationName: 'Client B' },
      ],
      organisationSpecific: ['Visits'],
    });
    expect(db.dashboardLayout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ organisationId: 'org2', createdByUserId: 'u1', isDefault: true, name: 'Board pack' }),
      }),
    );
  });

  it('copies nothing unless the caller is an Owner or Admin in every organisation named', async () => {
    expect((await POST(req('POST', { organisationIds: ['org2', 'org4'] }), ctx)).status).toBe(403);
    expect((await POST(req('POST', { organisationIds: ['org2', 'stranger'] }), ctx)).status).toBe(403);
    expect(db.dashboardLayout.create).not.toHaveBeenCalled();
  });

  it('refuses another organisation’s dashboard, a copy onto itself, and a bad body', async () => {
    db.dashboardLayout.findUnique.mockResolvedValueOnce({ id: 'lay1', organisationId: 'org2', name: 'Theirs', layoutConfig: {} });
    expect((await POST(req('POST', { organisationIds: ['org3'] }), ctx)).status).toBe(404);
    expect((await POST(req('POST', { organisationIds: ['org1'] }), ctx)).status).toBe(422);
    expect((await POST(req('POST', { organisationIds: [] }), ctx)).status).toBe(422);
    expect((await POST(req('POST', { organisationIds: ['org2'], layoutConfig: {} }), ctx)).status).toBe(422);
    expect(db.dashboardLayout.create).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/dashboard/layouts/[id]/copy (undo)', () => {
  it('deletes the caller’s own copies in organisations they still manage', async () => {
    db.dashboardLayout.findMany.mockResolvedValue([
      { id: 'copy-org2', organisationId: 'org2' },
      { id: 'copy-org3', organisationId: 'org3' },
    ]);
    const res = await DELETE(req('DELETE', { layoutIds: ['copy-org2', 'copy-org3'] }));
    expect(await res.json()).toEqual({ deleted: 2 });
    expect(db.dashboardLayout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['copy-org2', 'copy-org3'] }, createdByUserId: 'u1' } }),
    );
    expect(db.dashboardLayout.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['copy-org2', 'copy-org3'] } } });
  });

  it('deletes nothing when any layout is not theirs or sits where they no longer manage', async () => {
    db.dashboardLayout.findMany.mockResolvedValue([{ id: 'copy-org2', organisationId: 'org2' }]);
    expect((await DELETE(req('DELETE', { layoutIds: ['copy-org2', 'someone-elses'] }))).status).toBe(404);
    db.dashboardLayout.findMany.mockResolvedValue([{ id: 'copy-org4', organisationId: 'org4' }]);
    expect((await DELETE(req('DELETE', { layoutIds: ['copy-org4'] }))).status).toBe(404);
    expect(db.dashboardLayout.deleteMany).not.toHaveBeenCalled();
  });
});

describe('organisationSpecificWidgets', () => {
  it('names cards reading a field outside the shared metric fields, anywhere in their metric', () => {
    expect(
      organisationSpecificWidgets([
        { id: 'a', widgetType: 'kpi-headcount' },
        { id: 'b', widgetType: 'custom-metric', config: { metricConfig: { field: 'employee.count', groupBy: 'employee.department' } } },
        { id: 'c', widgetType: 'custom-metric', config: { metricConfig: { field: 'employee.count', filters: [{ field: 'cf_site' }] } } },
        { id: 'd', widgetType: 'custom-metric', config: { title: 'Rate', metricConfig: { denominator: { field: 'ds_visits' } } } },
      ]),
    ).toEqual(['c', 'Rate']);
  });
});
