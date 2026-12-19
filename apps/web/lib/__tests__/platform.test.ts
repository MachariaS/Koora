import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { auth, jar, findUnique, agent } = vi.hoisted(() => ({
  auth: vi.fn(),
  jar: { get: vi.fn() },
  findUnique: vi.fn(),
  agent: { hasPassedTwoFactor: vi.fn(), startTwoFactorSetup: vi.fn(), passTwoFactor: vi.fn() },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth, currentUser: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar }));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: { user: { findUnique } } }));
vi.mock('@koora/agent', async () => ({ ...(await vi.importActual<object>('@koora/agent')), ...agent }));

import { PlatformError } from '@koora/agent';
import { requirePlatformUser } from '../platform';
import { CONSOLE_COOKIE, staffSecretSealer } from '../consoleSession';
import { POST as setup } from '@/app/api/admin/two-factor/setup/route';
import { POST as verify } from '@/app/api/admin/two-factor/verify/route';

const STAFF = { id: 'u1', email: 'staff@koorahr.me', name: null, platformRole: 'SUPPORT' };
const codeRequest = (body: unknown) =>
  new NextRequest('https://admin.koorahr.me/api/admin/two-factor/verify', { method: 'POST', body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.CREDENTIALS_KEYS = `1:${Buffer.alloc(32, 7).toString('base64')}`;
  auth.mockResolvedValue({ userId: 'clerk1', sessionId: 'sess_1' });
  jar.get.mockReturnValue({ value: 'token' });
  findUnique.mockResolvedValue(STAFF);
  agent.hasPassedTwoFactor.mockResolvedValue(true);
});

describe('console access (O4)', () => {
  it('lets staff in after a code, checked against this sign-in session', async () => {
    expect(await requirePlatformUser()).toEqual(STAFF);
    expect(jar.get).toHaveBeenCalledWith(CONSOLE_COOKIE);
    expect(agent.hasPassedTwoFactor).toHaveBeenCalledWith('u1', 'sess_1', 'token');
  });

  it('answers 403 to staff who have not entered a code', async () => {
    agent.hasPassedTwoFactor.mockResolvedValue(false);
    expect(((await requirePlatformUser()) as NextResponse).status).toBe(403);
  });

  it('only the two-factor routes open before the second step', () => {
    const root = join(__dirname, '../../app/api/admin');
    const routes = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('route.ts'));
    expect(routes.length).toBeGreaterThan(10);
    for (const route of routes) {
      const source = readFileSync(join(root, route), 'utf8');
      const early = source.includes('requireStaffSession');
      expect([route, early]).toEqual([route, route.startsWith('two-factor')]);
      if (!early) expect(source).toContain('requirePlatformUser(');
    }
  });
});

describe('authenticator routes (O4)', () => {
  it.each([
    ['signed out', () => auth.mockResolvedValue({ userId: null, sessionId: null }), 401],
    ['a customer', () => findUnique.mockResolvedValue({ ...STAFF, platformRole: 'NONE' }), 404],
  ])('refuse someone who is %s', async (_who, arrange, status) => {
    arrange();
    expect((await setup()).status).toBe(status);
    expect((await verify(codeRequest({ code: '123456' }))).status).toBe(status);
    expect(agent.startTwoFactorSetup).not.toHaveBeenCalled();
    expect(agent.passTwoFactor).not.toHaveBeenCalled();
  });

  it('draws the QR code here, as an image in the reply', async () => {
    agent.hasPassedTwoFactor.mockResolvedValue(false);
    agent.startTwoFactorSetup.mockResolvedValue({ secret: 'ABC', url: 'otpauth://totp/x?secret=ABC' });
    const res = await setup();
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).qr).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('sets an httpOnly cookie on a right code', async () => {
    agent.hasPassedTwoFactor.mockResolvedValue(false);
    agent.passTwoFactor.mockResolvedValue({ token: 'fresh', expiresAt: new Date('2030-01-01') });
    const res = await verify(codeRequest({ code: '123 456' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ backupCodes: null });
    expect(res.headers.get('set-cookie')).toMatch(/koora_console=fresh; Path=\/;.*HttpOnly; SameSite=lax/i);
    expect(agent.passTwoFactor).toHaveBeenCalledWith(STAFF, 'sess_1', '123456', staffSecretSealer);
  });

  it('refuses malformed and wrong codes without a cookie', async () => {
    expect((await verify(codeRequest({ code: 'nope' }))).status).toBe(422);
    expect(agent.passTwoFactor).not.toHaveBeenCalled();
    agent.passTwoFactor.mockRejectedValue(new PlatformError('Too many wrong codes.', 429));
    const res = await verify(codeRequest({ code: '123456' }));
    expect(res.status).toBe(429);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('seals the secret to one person', () => {
    const sealed = staffSecretSealer.seal('SECRET', 'u1');
    expect(JSON.stringify(sealed)).not.toContain('SECRET');
    expect(staffSecretSealer.open(sealed, 'u1')).toBe('SECRET');
    expect(() => staffSecretSealer.open(sealed, 'u2')).toThrow();
  });
});
