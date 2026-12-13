import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics, DimensionError } = vi.hoisted(() => {
  class DimensionError extends Error {
    constructor(
      message: string,
      readonly status = 400,
    ) {
      super(message);
    }
  }
  return {
    db: { user: { findUnique: vi.fn() } },
    analytics: {
      getDimensionSettings: vi.fn(),
      linkDimensionField: vi.fn(),
      unlinkDimensionField: vi.fn(),
      addDimensionAlias: vi.fn(),
      removeDimensionAlias: vi.fn(),
    },
    DimensionError,
  };
});

const authed = vi.hoisted(() => ({ userId: 'clerk_1' as string | null }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => authed }));
vi.mock('@koora/db', async () => {
  const fields = await vi.importActual<typeof import('@koora/db/src/customFields')>('@koora/db/src/customFields');
  const datasets = await vi.importActual<typeof import('@koora/db/src/datasets')>('@koora/db/src/datasets');
  const dimensions = await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions');
  return { ...fields, ...datasets, ...dimensions, prisma: db };
});
// The real schemas (validation imports them); the services are mocked.
vi.mock('@koora/analytics', async () => ({ ...(await vi.importActual<object>('@koora/analytics')), ...analytics, DimensionError }));

import { GET, POST } from '../route';
import { DELETE as unlink } from '../links/[id]/route';
import { DELETE as removeAlias } from '../aliases/[id]/route';

const params = { params: Promise.resolve({ id: 'x1' }) };
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/dimensions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const del = (path: string) => new NextRequest(`http://localhost/api/dimensions/${path}`, { method: 'DELETE' });

beforeEach(() => {
  vi.clearAllMocks();
  authed.userId = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
});

describe('shared dimension routes (F3.3)', () => {
  it('needs a signed-in member of an organisation', async () => {
    authed.userId = null;
    expect((await GET()).status).toBe(401);
    expect((await POST(post({ kind: 'link', dimension: 'location', fieldKey: 'ds_a.attr.b' }))).status).toBe(401);
    expect((await unlink(del('links/x1'), params)).status).toBe(401);
    expect(analytics.linkDimensionField).not.toHaveBeenCalled();
  });

  it('lists the caller organisation’s dimensions', async () => {
    analytics.getDimensionSettings.mockResolvedValue([{ key: 'location' }]);
    const res = await GET();
    expect(await res.json()).toEqual({ dimensions: [{ key: 'location' }] });
    expect(analytics.getDimensionSettings).toHaveBeenCalledWith('org1');
  });

  it('links a field and adds an alias within the caller organisation', async () => {
    analytics.linkDimensionField.mockResolvedValue({ id: 'l1' });
    const linked = await POST(post({ kind: 'link', dimension: 'location', fieldKey: 'ds_visits.attr.clinic' }));
    expect(linked.status).toBe(201);
    expect(analytics.linkDimensionField).toHaveBeenCalledWith('org1', 'location', 'ds_visits.attr.clinic');

    analytics.addDimensionAlias.mockResolvedValue({ id: 'a1' });
    const aliased = await POST(post({ kind: 'alias', dimension: 'location', alias: ' Kiambu Rd ', canonical: 'Kiambu Road' }));
    expect(aliased.status).toBe(201);
    expect(analytics.addDimensionAlias).toHaveBeenCalledWith('org1', 'location', 'Kiambu Rd', 'Kiambu Road');
  });

  it('validates the body', async () => {
    expect((await POST(post({ kind: 'link', dimension: 'planet', fieldKey: 'x' }))).status).toBe(422);
    expect((await POST(post({ kind: 'alias', dimension: 'location', alias: '', canonical: 'Karen' }))).status).toBe(422);
    expect((await POST(post({ kind: 'link', dimension: 'location', fieldKey: 'x', organisationId: 'org2' }))).status).toBe(422);
    expect(analytics.linkDimensionField).not.toHaveBeenCalled();
  });

  it('maps refusals to their status', async () => {
    analytics.linkDimensionField.mockRejectedValue(new DimensionError('Already linked.', 409));
    const res = await POST(post({ kind: 'link', dimension: 'location', fieldKey: 'ds_visits.attr.clinic' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'Already linked.' });
  });

  it('unlinks and removes within the caller organisation, returning what went', async () => {
    analytics.unlinkDimensionField.mockResolvedValue({ id: 'x1', fieldKey: 'ds_a.attr.b' });
    expect(await (await unlink(del('links/x1'), params)).json()).toEqual({ link: { id: 'x1', fieldKey: 'ds_a.attr.b' } });
    expect(analytics.unlinkDimensionField).toHaveBeenCalledWith('org1', 'x1');

    analytics.removeDimensionAlias.mockRejectedValue(new DimensionError('Alias not found.', 404));
    expect((await removeAlias(del('aliases/x1'), params)).status).toBe(404);
    expect(analytics.removeDimensionAlias).toHaveBeenCalledWith('org1', 'x1');
  });
});

describe('shared dimension roles (F3.6)', () => {
  it('lets Members read but not change', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'MEMBER' });
    expect((await POST(post({ kind: 'alias', dimension: 'location', alias: 'NYC', canonical: 'New York' }))).status).toBe(403);
    expect((await unlink(new NextRequest('http://localhost/x', { method: 'DELETE' }), params)).status).toBe(403);
    expect((await removeAlias(new NextRequest('http://localhost/x', { method: 'DELETE' }), params)).status).toBe(403);
    expect(analytics.addDimensionAlias).not.toHaveBeenCalled();
  });
});
