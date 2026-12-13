// Read-only share links to a dashboard (F4.3). The token is 32 random bytes
// shown once; only its SHA-256 is stored, so a database read cannot rebuild a
// link. A password is stored as a scrypt hash, and a correct one sets an
// HttpOnly cookie keyed by the hash, so changing or removing the password
// signs every viewer out. Shared views always read with Member access:
// restricted fields never leave the organisation.

import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { filterValuesSchema, type FilterValues } from '@/lib/widgets/query';
import type { LayoutConfig } from '@/lib/widgets/registry';

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const SHARE_EXPIRY_DAYS = [1, 7, 30, 90] as const;
/** Wrong passwords in a row that lock a link until an Owner or Admin restores it. */
export const MAX_FAILED_UNLOCKS = 10;

export const createShareSchema = z
  .object({
    expiresInDays: z
      .number()
      .int()
      .refine((d) => (SHARE_EXPIRY_DAYS as readonly number[]).includes(d), 'Choose 1, 7, 30 or 90 days.'),
    password: z
      .string()
      .min(8, 'A password needs at least 8 characters.')
      .max(128, 'A password can have at most 128 characters.')
      .optional(),
    filters: filterValuesSchema,
  })
  .strict();

export const updateShareSchema = z.object({ revoked: z.boolean() }).strict();

export const unlockShareSchema = z.object({ password: z.string().min(1, 'Enter the password.').max(128) }).strict();

// ── Tokens and passwords ──────────────────────────────────────────────────────

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newShareToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashShareToken(token) };
}

export async function hashSharePassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifySharePassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** The cookie a viewer holds after entering the right password. */
export function unlockCookieName(shareId: string): string {
  return `koora_share_${shareId}`;
}

export function unlockCookieValue(share: { id: string; passwordHash: string }): string {
  return createHmac('sha256', share.passwordHash).update(share.id).digest('base64url');
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ── Looking a link up ─────────────────────────────────────────────────────────

export type ShareStatus = 'active' | 'expired' | 'revoked' | 'locked';

export function shareStatus(
  share: { expiresAt: Date; revokedAt: Date | null; failedUnlocks: number },
  now: Date = new Date(),
): ShareStatus {
  if (share.revokedAt) return 'revoked';
  if (share.expiresAt <= now) return 'expired';
  if (share.failedUnlocks >= MAX_FAILED_UNLOCKS) return 'locked';
  return 'active';
}

export interface ResolvedShare {
  id: string;
  organisationId: string;
  organisationName: string;
  layoutId: string;
  layoutName: string;
  widgets: LayoutConfig['widgets'];
  filters: FilterValues;
  passwordHash: string | null;
  expiresAt: Date;
}

/**
 * The share link a token names, or why it cannot be opened. A malformed,
 * unknown, revoked, expired or locked link all look the same to the viewer
 * ('unavailable'), so a link holder learns nothing about other links.
 */
export async function resolveShare(
  token: string,
  now: Date = new Date(),
): Promise<{ share: ResolvedShare } | { unavailable: true }> {
  if (!TOKEN_PATTERN.test(token)) return { unavailable: true };
  const row = await prisma.shareLink.findUnique({
    where: { tokenHash: hashShareToken(token) },
    include: {
      layout: { select: { id: true, name: true, layoutConfig: true, organisationId: true } },
      organisation: { select: { name: true } },
    },
  });
  // The layout must still belong to the link's organisation.
  if (!row || row.layout.organisationId !== row.organisationId) return { unavailable: true };
  if (shareStatus(row, now) !== 'active') return { unavailable: true };
  const filters = filterValuesSchema.safeParse(row.filters);
  if (!filters.success) return { unavailable: true };
  const config = row.layout.layoutConfig as unknown as LayoutConfig | null;
  return {
    share: {
      id: row.id,
      organisationId: row.organisationId,
      organisationName: row.organisation.name,
      layoutId: row.layout.id,
      layoutName: row.layout.name,
      widgets: Array.isArray(config?.widgets) ? config.widgets : [],
      filters: filters.data,
      passwordHash: row.passwordHash,
      expiresAt: row.expiresAt,
    },
  };
}

/** Whether the viewer may see the dashboard: no password, or the cookie a correct password set. */
export function shareUnlocked(share: Pick<ResolvedShare, 'id' | 'passwordHash'>, cookie: string | undefined): boolean {
  if (!share.passwordHash) return true;
  if (!cookie) return false;
  return sameString(cookie, unlockCookieValue({ id: share.id, passwordHash: share.passwordHash }));
}

/** A share link as its organisation sees it: never the token or the password hash. */
export function shareSummary(
  share: {
    id: string;
    layoutId: string;
    passwordHash: string | null;
    filters: unknown;
    expiresAt: Date;
    revokedAt: Date | null;
    failedUnlocks: number;
    viewCount: number;
    lastViewedAt: Date | null;
    createdAt: Date;
    createdBy?: { name: string | null; email: string } | null;
  },
  now: Date = new Date(),
) {
  return {
    id: share.id,
    layoutId: share.layoutId,
    hasPassword: Boolean(share.passwordHash),
    filters: share.filters,
    expiresAt: share.expiresAt.toISOString(),
    revokedAt: share.revokedAt?.toISOString() ?? null,
    status: shareStatus(share, now),
    viewCount: share.viewCount,
    lastViewedAt: share.lastViewedAt?.toISOString() ?? null,
    createdAt: share.createdAt.toISOString(),
    createdBy: share.createdBy ? share.createdBy.name || share.createdBy.email : null,
  };
}

export type ShareSummary = ReturnType<typeof shareSummary>;
