// The console's second step (O4): a six-digit code from an authenticator app
// (TOTP, RFC 6238), or a single-use backup code. Staff only; customers sign in
// as before. A right code unlocks the console for one sign-in session.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '@koora/db';
import { recordAdminAction, type AdminActor } from './adminAudit';
import { PlatformError } from './platform';

const STEP_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BACKUP_CODES = 10;
const BACKUP_LENGTH = 10;
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
export const CONSOLE_SESSION_MS = 12 * 60 * 60 * 1000;

/** Seals the authenticator secret for storage; the app supplies the encryption. */
export interface SecretSealer {
  seal(secret: string, userId: string): Prisma.InputJsonObject;
  open(stored: unknown, userId: string): string;
  /** True when the value was sealed with an older key. */
  isStale(stored: unknown): boolean;
}

/** An authenticator code or a backup code, as people type them. */
export const twoFactorCodeSchema = z
  .object({
    code: z
      .string()
      .max(40)
      .transform((c) => c.replace(/[\s-]/g, '').toUpperCase())
      .refine((c) => /^\d{6}$/.test(c) || /^[A-Z2-7]{10}$/.test(c), 'Enter the six digits from your app, or a backup code.'),
  })
  .strict();

// ── Codes (pure) ─────────────────────────────────────────────────────────────

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits > 0 ? out + BASE32[(value << (5 - bits)) & 31] : out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Not a base32 value.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / 1000 / STEP_SECONDS);
}

/** The six-digit code for a 30-second step. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step a code belongs to, allowing a phone clock 30 seconds out; null when wrong or already used. */
export function matchTotp(secret: string, code: string, now: Date, lastStep = 0): number | null {
  const current = totpStep(now);
  for (const step of [current, current - 1, current + 1]) {
    if (step <= lastStep) continue;
    const expected = Buffer.from(totpCode(secret, step));
    const given = Buffer.from(code);
    if (expected.length === given.length && timingSafeEqual(expected, given)) return step;
  }
  return null;
}

/** The link an authenticator app reads from the QR code. */
export function otpauthUrl(secret: string, email: string): string {
  const issuer = 'Koora Console';
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function makeBackupCode(): string {
  return Array.from({ length: BACKUP_LENGTH }, () => BASE32[randomInt(32)]).join('');
}

// ── Setting up ───────────────────────────────────────────────────────────────

/** Whether this person has finished setting up an authenticator app. */
export async function hasAuthenticator(userId: string): Promise<boolean> {
  const row = await prisma.staffTwoFactor.findUnique({ where: { userId }, select: { confirmedAt: true } });
  return Boolean(row?.confirmedAt);
}

/** Makes a new secret to scan. Refused once an authenticator is confirmed. */
export async function startTwoFactorSetup(
  user: { id: string; email: string },
  sealer: SecretSealer,
  now = new Date(),
): Promise<{ secret: string; url: string }> {
  const secret = base32Encode(randomBytes(20));
  const data = { secret: sealer.seal(secret, user.id), startedAt: now, lastStep: 0, failedAttempts: 0, lockedUntil: null };
  const replaced = await prisma.staffTwoFactor.updateMany({ where: { userId: user.id, confirmedAt: null }, data });
  if (replaced.count === 0) {
    // createMany with skipDuplicates: an existing row here is a confirmed one, which must stay.
    const created = await prisma.staffTwoFactor.createMany({ data: [{ userId: user.id, ...data }], skipDuplicates: true });
    if (created.count === 0) throw new PlatformError('Your authenticator app is already set up.', 409);
  }
  return { secret, url: otpauthUrl(secret, user.email) };
}

// ── Checking a code ──────────────────────────────────────────────────────────

/**
 * Counts an attempt before the code is checked, so requests sent together
 * cannot get extra guesses. The last attempt locks straight away; a right
 * code clears it.
 */
async function reserveAttempt(userId: string, now: Date): Promise<{ last: boolean }> {
  const unlocked = { userId, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] };
  const counted = await prisma.staffTwoFactor.updateMany({
    where: { ...unlocked, failedAttempts: { lt: MAX_ATTEMPTS - 1 } },
    data: { failedAttempts: { increment: 1 } },
  });
  if (counted.count > 0) return { last: false };
  const locked = await prisma.staffTwoFactor.updateMany({
    where: { ...unlocked, failedAttempts: { gte: MAX_ATTEMPTS - 1 } },
    data: { failedAttempts: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) },
  });
  if (locked.count > 0) return { last: true };
  throw new PlatformError('Too many wrong codes. Wait 15 minutes, then try again.', 429);
}

async function refuse(actor: AdminActor, last: boolean): Promise<never> {
  if (last) {
    await recordAdminAction(actor, 'two_factor.locked');
    throw new PlatformError('Too many wrong codes. Wait 15 minutes, then try again.', 429);
  }
  throw new PlatformError('That code isn’t right. Use the newest code in your app; each one works once.', 422);
}

async function openSession(userId: string, clerkSessionId: string, now: Date) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + CONSOLE_SESSION_MS);
  await prisma.staffConsoleSession.deleteMany({ where: { userId, expiresAt: { lte: now } } });
  await prisma.staffConsoleSession.create({ data: { tokenHash: sha256(token), userId, clerkSessionId, expiresAt } });
  return { token, expiresAt };
}

export interface TwoFactorPass {
  token: string;
  expiresAt: Date;
  /** Only when this code finished the set-up: shown once, never again. */
  backupCodes?: string[];
}

/**
 * Checks a code. The first right one confirms a new authenticator and returns
 * the backup codes; later ones open the console for this sign-in session.
 */
export async function passTwoFactor(
  actor: AdminActor,
  clerkSessionId: string,
  code: string,
  sealer: SecretSealer,
  now = new Date(),
): Promise<TwoFactorPass> {
  const row = await prisma.staffTwoFactor.findUnique({ where: { userId: actor.id } });
  if (!row) throw new PlatformError('Set up your authenticator app first.', 409);
  const { last } = await reserveAttempt(actor.id, now);
  const clear = { failedAttempts: 0, lockedUntil: null };

  if (code.length === BACKUP_LENGTH) {
    const hash = sha256(code);
    if (!row.confirmedAt || !row.backupCodes.includes(hash)) return refuse(actor, last);
    const left = row.backupCodes.filter((c) => c !== hash);
    const used = await prisma.staffTwoFactor.updateMany({
      where: { userId: actor.id, startedAt: row.startedAt, backupCodes: { equals: row.backupCodes } },
      data: { ...clear, backupCodes: left },
    });
    if (used.count === 0) return refuse(actor, last);
    await recordAdminAction(actor, 'two_factor.sign_in', { details: { with: 'backup code', backupCodesLeft: left.length } });
    return openSession(actor.id, clerkSessionId, now);
  }

  const secret = sealer.open(row.secret, actor.id);
  const step = matchTotp(secret, code, now, row.lastStep);
  if (step === null) return refuse(actor, last);

  const backupCodes = row.confirmedAt ? undefined : Array.from({ length: BACKUP_CODES }, makeBackupCode);
  // The conditions make each code work once, and only for the secret just read.
  const accepted = await prisma.staffTwoFactor.updateMany({
    where: { userId: actor.id, startedAt: row.startedAt, confirmedAt: row.confirmedAt, lastStep: { lt: step } },
    data: {
      ...clear,
      lastStep: step,
      ...(backupCodes && { confirmedAt: now, backupCodes: backupCodes.map(sha256) }),
      ...(sealer.isStale(row.secret) && { secret: sealer.seal(secret, actor.id) }),
    },
  });
  if (accepted.count === 0) return refuse(actor, last);
  await recordAdminAction(actor, backupCodes ? 'two_factor.set_up' : 'two_factor.sign_in');
  const session = await openSession(actor.id, clerkSessionId, now);
  return { ...session, backupCodes: backupCodes?.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
}

/** Whether this browser passed the second step in this sign-in session. */
export async function hasPassedTwoFactor(
  userId: string,
  clerkSessionId: string | null | undefined,
  token: string | undefined,
  now = new Date(),
): Promise<boolean> {
  if (!token || !clerkSessionId) return false;
  const session = await prisma.staffConsoleSession.findUnique({ where: { tokenHash: sha256(token) } });
  return Boolean(
    session && session.userId === userId && session.clerkSessionId === clerkSessionId && session.expiresAt > now,
  );
}
