import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, analytics } = vi.hoisted(() => ({
  db: { shareLink: { findUnique: vi.fn(), update: vi.fn() } },
  analytics: { analyticsResponse: vi.fn() },
}));

vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
}));
vi.mock('@/lib/analytics', () => analytics);

import { POST as unlock } from '../unlock/route';
import { GET as widgetData } from '../widgets/[widgetId]/route';
import {
  hashSharePassword,
  hashShareToken,
  MAX_FAILED_UNLOCKS,
  newShareToken,
  unlockCookieName,
  unlockCookieValue,
} from '@/lib/shares';

const { token } = newShareToken();
const FILTERS = { preset: 'custom', from: '2026-01-01', to: '2026-06-30', departments: ['Sales'], months: 6 };
const WIDGETS = [
  { id: 'w-kpi', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} },
  { id: 'w-card', widgetType: 'custom-card', x: 3, y: 0, w: 3, h: 2, config: { metricConfig: { field: 'offer.baseSalary', aggregation: 'sum' } } },
  { id: 'w-hires', widgetType: 'table-recent-hires', x: 0, y: 2, w: 6, h: 4, config: {} },
];

let passwordHash: string | null = null;

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sh1',
    organisationId: 'org1',
    layoutId: 'lay1',
    passwordHash,
    filters: FILTERS,
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    failedUnlocks: 0,
    layout: { id: 'lay1', name: 'Board pack', organisationId: 'org1', layoutConfig: { widgets: WIDGETS } },
    organisation: { name: 'Acme' },
    ...overrides,
  };
}

const widgetReq = (widgetId: string, cookie?: string) =>
  widgetData(
    new NextRequest(`http://localhost/api/public/share/${token}/widgets/${widgetId}`, {
      headers: cookie ? { cookie: `${unlockCookieName('sh1')}=${cookie}` } : {},
    }),
    { params: Promise.resolve({ token, widgetId }) },
  );

const unlockReq = (password: string) =>
  unlock(
    new NextRequest(`http://localhost/api/public/share/${token}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }),
    { params: Promise.resolve({ token }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  passwordHash = null;
  db.shareLink.findUnique.mockImplementation(async () => row());
  db.shareLink.update.mockResolvedValue({ failedUnlocks: 1 });
  analytics.analyticsResponse.mockResolvedValue(NextResponse.json({ value: 42 }));
});

describe('GET /api/public/share/[token]/widgets/[widgetId] (F4.3)', () => {
  it('answers a widget of the shared dashboard with Member access and the link’s filters', async () => {
    const res = await widgetReq('w-kpi');
    expect(res.status).toBe(200);
    expect(db.shareLink.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tokenHash: hashShareToken(token) } }));
    const [orgId, access, query] = analytics.analyticsResponse.mock.calls[0];
    expect(orgId).toBe('org1');
    // Member access: restricted fields are refused, never shown.
    expect(access).toEqual({ restricted: false });
    expect(Object.fromEntries(query)).toEqual({ from: '2026-01-01', to: '2026-06-30', months: '6', department: 'Sales', metric: 'headcount' });
  });

  it('reads a custom card that uses a restricted field with Member access too', async () => {
    await widgetReq('w-card');
    const [, access, query] = analytics.analyticsResponse.mock.calls[0];
    expect(access).toEqual({ restricted: false });
    expect(JSON.parse(query.get('metricConfig'))).toEqual({ field: 'offer.baseSalary', aggregation: 'sum' });
  });

  it('never answers the recent hires table, which lists people by name', async () => {
    expect((await widgetReq('w-hires')).status).toBe(404);
    expect(analytics.analyticsResponse).not.toHaveBeenCalled();
  });

  it('answers only widgets on the dashboard', async () => {
    expect((await widgetReq('w-other')).status).toBe(404);
    expect(analytics.analyticsResponse).not.toHaveBeenCalled();
  });

  it.each([
    ['revoked', { revokedAt: new Date() }],
    ['expired', { expiresAt: new Date(Date.now() - 1000) }],
    ['locked', { failedUnlocks: MAX_FAILED_UNLOCKS }],
  ])('refuses a %s link', async (_label, overrides) => {
    db.shareLink.findUnique.mockImplementation(async () => row(overrides));
    expect((await widgetReq('w-kpi')).status).toBe(404);
    expect(analytics.analyticsResponse).not.toHaveBeenCalled();
  });

  it('needs the password cookie when the link has a password', async () => {
    passwordHash = await hashSharePassword('correct horse');
    expect((await widgetReq('w-kpi')).status).toBe(401);
    expect((await widgetReq('w-kpi', 'forged')).status).toBe(401);
    expect((await widgetReq('w-kpi', unlockCookieValue({ id: 'sh1', passwordHash }))).status).toBe(200);
  });
});

describe('POST /api/public/share/[token]/unlock (F4.3)', () => {
  beforeEach(async () => {
    passwordHash = await hashSharePassword('correct horse');
  });

  it('sets an HttpOnly cookie for the right password', async () => {
    const res = await unlockReq('correct horse');
    expect(res.status).toBe(200);
    const cookie = res.cookies.get(unlockCookieName('sh1'));
    expect(cookie?.value).toBe(unlockCookieValue({ id: 'sh1', passwordHash: passwordHash! }));
    expect(cookie?.httpOnly).toBe(true);
    expect(db.shareLink.update).toHaveBeenCalledWith({ where: { id: 'sh1' }, data: { failedUnlocks: 0 } });
  });

  it('counts a wrong password and sets no cookie', async () => {
    const res = await unlockReq('wrong horse');
    expect(res.status).toBe(401);
    expect(res.cookies.get(unlockCookieName('sh1'))).toBeUndefined();
    expect(db.shareLink.update).toHaveBeenCalledWith(expect.objectContaining({ data: { failedUnlocks: { increment: 1 } } }));
  });

  it('locks the link at the tenth wrong password', async () => {
    db.shareLink.update.mockResolvedValue({ failedUnlocks: MAX_FAILED_UNLOCKS });
    expect((await unlockReq('wrong horse')).status).toBe(429);
  });

  it('refuses an unknown link', async () => {
    db.shareLink.findUnique.mockResolvedValue(null);
    expect((await unlockReq('correct horse')).status).toBe(404);
    expect(db.shareLink.update).not.toHaveBeenCalled();
  });
});
