import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn() }, auditLog: { create: vi.fn(), findFirst: vi.fn() } },
  analytics: {
    getMetricFields: vi.fn(),
    listDatasetLinks: vi.fn(),
    checkDatasetLink: vi.fn(),
    createDatasetLink: vi.fn(),
    removeDatasetLink: vi.fn(),
    restoreDatasetLink: vi.fn(),
    suggestDatasetLinks: vi.fn(),
  },
}));
const authed = vi.hoisted(() => ({ userId: 'clerk_1' as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => authed }));
vi.mock('@/lib/audit', () => ({ audit: vi.fn() }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/customFields')),
  ...(await vi.importActual<object>('@koora/db/src/datasets')),
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@koora/analytics', async () => ({ ...(await vi.importActual<object>('@koora/analytics')), ...analytics }));

import { DatasetLinkError, METRIC_FIELDS } from '@koora/analytics';
import { audit } from '@/lib/audit';
import { GET, POST } from '../route';
import { DELETE, PATCH } from '../[id]/route';
import { POST as check } from '../check/route';
import { GET as suggestions } from '../suggestions/route';

const req = (body: unknown, method = 'POST') =>
  new NextRequest('http://localhost/api/dataset-links', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: 'l1' }) };
const PAIR = { a: 'employee.email', b: 'application.candidateEmail' };
const LINK = { id: 'l1', fromField: PAIR.b, toField: PAIR.a };
const CHECK = {
  from: { key: PAIR.b, label: 'Email', entity: 'application', dataset: 'Applications' },
  to: { key: PAIR.a, label: 'Email', entity: 'employee', dataset: 'Employees' },
  rows: 10, matched: 9, blank: 0, repeated: 0, matchPercent: 90,
};

beforeEach(() => {
  vi.clearAllMocks();
  authed.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  analytics.getMetricFields.mockResolvedValue(METRIC_FIELDS);
});

describe('dataset link routes (D1.4)', () => {
  it('are for Owners and Admins only', async () => {
    const calls = () => [GET(), POST(req(PAIR)), PATCH(req({ restore: true }, 'PATCH'), params), DELETE(req({}), params), check(req(PAIR)), suggestions()];
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await Promise.all(calls())).map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403]);
    authed.userId = null;
    expect((await Promise.all(calls())).map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
    for (const [name, fn] of Object.entries(analytics)) expect(fn, name).not.toHaveBeenCalled();
  });

  it('lists links and the fields datasets can be matched on', async () => {
    analytics.listDatasetLinks.mockResolvedValue([{ id: 'l1', from: CHECK.from, to: CHECK.to, check: CHECK }]);
    const body = await (await GET()).json();
    expect(analytics.listDatasetLinks).toHaveBeenCalledWith('org1');
    expect(body.links).toHaveLength(1);
    const employees = body.datasets.find((d: { entity: string }) => d.entity === 'employee');
    expect(employees.fields.map((f: { key: string }) => f.key)).toContain('employee.email');
  });

  it('checks a match without saving', async () => {
    analytics.checkDatasetLink.mockResolvedValue(CHECK);
    expect((await (await check(req(PAIR))).json()).check.matchPercent).toBe(90);
    expect(analytics.checkDatasetLink).toHaveBeenCalledWith('org1', PAIR.a, PAIR.b);
    expect(analytics.createDatasetLink).not.toHaveBeenCalled();
  });

  it('saves and records a link in the caller’s organisation', async () => {
    analytics.createDatasetLink.mockResolvedValue({ link: LINK, check: CHECK });
    const res = await POST(req(PAIR));
    expect(res.status).toBe(201);
    expect(analytics.createDatasetLink).toHaveBeenCalledWith('org1', 'u1', PAIR.a, PAIR.b);
    expect(audit).toHaveBeenCalledWith(expect.anything(), 'dataset_link.update', expect.objectContaining({ id: 'l1' }), expect.objectContaining({ matchPercent: 90 }));
  });

  it('explains a link that cannot be made, and refuses unknown input', async () => {
    analytics.createDatasetLink.mockRejectedValue(new DatasetLinkError('Values repeat on both sides.', 422));
    const res = await POST(req(PAIR));
    expect([res.status, (await res.json()).error]).toEqual([422, 'Values repeat on both sides.']);
    expect((await POST(req({ ...PAIR, organisationId: 'org2' }))).status).toBe(422);
    expect((await POST(req({ a: PAIR.a }))).status).toBe(422);
    expect(analytics.createDatasetLink).toHaveBeenCalledTimes(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it('removes and restores within the organisation, with a record of each', async () => {
    analytics.removeDatasetLink.mockResolvedValue(LINK);
    analytics.restoreDatasetLink.mockResolvedValue(LINK);
    expect((await DELETE(req({}), params)).status).toBe(200);
    expect((await PATCH(req({ restore: true }, 'PATCH'), params)).status).toBe(200);
    expect(analytics.removeDatasetLink).toHaveBeenCalledWith('org1', 'l1');
    expect(analytics.restoreDatasetLink).toHaveBeenCalledWith('org1', 'l1');
    expect(vi.mocked(audit).mock.calls.map((c) => c[1])).toEqual(['dataset_link.delete', 'dataset_link.update']);
    analytics.removeDatasetLink.mockRejectedValue(new DatasetLinkError('Link not found.', 404));
    expect((await DELETE(req({}), params)).status).toBe(404);
  });
});
