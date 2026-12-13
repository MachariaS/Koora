import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({ db: { shareLink: { findUnique: vi.fn() } } }));
vi.mock('@koora/db', () => ({ prisma: db }));

import {
  hashSharePassword,
  hashShareToken,
  MAX_FAILED_UNLOCKS,
  newShareToken,
  resolveShare,
  shareStatus,
  shareSummary,
  shareUnlocked,
  unlockCookieValue,
  verifySharePassword,
} from '../shares';

const NOW = new Date('2026-12-13T12:00:00Z');
const FILTERS = { preset: 'custom', from: '2026-01-01', to: '2026-06-30', departments: [], months: 6 };

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sh1',
    organisationId: 'org1',
    layoutId: 'lay1',
    passwordHash: null,
    filters: FILTERS,
    expiresAt: new Date('2026-12-20T00:00:00Z'),
    revokedAt: null,
    failedUnlocks: 0,
    layout: { id: 'lay1', name: 'Board pack', organisationId: 'org1', layoutConfig: { widgets: [{ id: 'w1' }] } },
    organisation: { name: 'Acme' },
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

describe('share tokens and passwords', () => {
  it('makes a URL-safe token and stores only its hash', () => {
    const { token, tokenHash } = newShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash).toBe(hashShareToken(token));
    expect(tokenHash).not.toContain(token);
    expect(newShareToken().token).not.toBe(token);
  });

  it('checks a password against its scrypt hash', async () => {
    const stored = await hashSharePassword('correct horse');
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain('correct horse');
    expect(await verifySharePassword('correct horse', stored)).toBe(true);
    expect(await verifySharePassword('wrong horse', stored)).toBe(false);
    expect(await verifySharePassword('correct horse', 'garbage')).toBe(false);
  });

  it('opens a password link only with the cookie for its current password', async () => {
    const passwordHash = await hashSharePassword('correct horse');
    const share = { id: 'sh1', passwordHash };
    expect(shareUnlocked(share, undefined)).toBe(false);
    expect(shareUnlocked(share, 'forged')).toBe(false);
    expect(shareUnlocked(share, unlockCookieValue(share))).toBe(true);
    // A cookie for another link, or for an older password, does not open it.
    expect(shareUnlocked(share, unlockCookieValue({ id: 'sh2', passwordHash }))).toBe(false);
    const changed = { id: 'sh1', passwordHash: await hashSharePassword('new password') };
    expect(shareUnlocked(changed, unlockCookieValue(share))).toBe(false);
    expect(shareUnlocked({ id: 'sh1', passwordHash: null }, undefined)).toBe(true);
  });
});

describe('shareStatus', () => {
  it('is revoked, expired, locked or active', () => {
    const base = { expiresAt: new Date('2026-12-20'), revokedAt: null, failedUnlocks: 0 };
    expect(shareStatus(base, NOW)).toBe('active');
    expect(shareStatus({ ...base, expiresAt: NOW }, NOW)).toBe('expired');
    expect(shareStatus({ ...base, revokedAt: NOW }, NOW)).toBe('revoked');
    expect(shareStatus({ ...base, failedUnlocks: MAX_FAILED_UNLOCKS }, NOW)).toBe('locked');
  });
});

describe('resolveShare', () => {
  it('looks the link up by the token’s hash', async () => {
    const { token, tokenHash } = newShareToken();
    db.shareLink.findUnique.mockResolvedValue(row());
    const result = await resolveShare(token, NOW);
    expect(db.shareLink.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tokenHash } }));
    expect(result).toEqual({
      share: expect.objectContaining({ id: 'sh1', organisationId: 'org1', layoutName: 'Board pack', organisationName: 'Acme', widgets: [{ id: 'w1' }] }),
    });
  });

  it('refuses a malformed token without reading the database', async () => {
    expect(await resolveShare('../etc', NOW)).toEqual({ unavailable: true });
    expect(db.shareLink.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown', null],
    ['revoked', row({ revokedAt: new Date('2026-12-01') })],
    ['expired', row({ expiresAt: new Date('2026-12-01') })],
    ['locked', row({ failedUnlocks: MAX_FAILED_UNLOCKS })],
    ['moved to another organisation', row({ layout: { ...row().layout, organisationId: 'org2' } })],
    ['saved with bad filters', row({ filters: { preset: 'forever' } })],
  ])('treats a %s link as unavailable', async (_label, value) => {
    db.shareLink.findUnique.mockResolvedValue(value);
    expect(await resolveShare(newShareToken().token, NOW)).toEqual({ unavailable: true });
  });
});

describe('shareSummary', () => {
  it('never carries the token hash or password hash', () => {
    const summary = shareSummary(
      {
        ...row({ passwordHash: 'scrypt$a$b' }),
        tokenHash: 'secret-hash',
        viewCount: 3,
        lastViewedAt: null,
        createdAt: NOW,
        createdBy: { name: null, email: 'owner@example.com' },
      } as Parameters<typeof shareSummary>[0],
      NOW,
    );
    expect(summary).toMatchObject({ hasPassword: true, status: 'active', viewCount: 3, createdBy: 'owner@example.com' });
    expect(JSON.stringify(summary)).not.toContain('secret-hash');
    expect(JSON.stringify(summary)).not.toContain('scrypt');
  });
});
