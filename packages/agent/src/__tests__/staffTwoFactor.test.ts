import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  base32Decode,
  base32Encode,
  CONSOLE_SESSION_MS,
  hasAuthenticator,
  hasPassedTwoFactor,
  matchTotp,
  otpauthUrl,
  passTwoFactor,
  startTwoFactorSetup,
  totpCode,
  totpStep,
  twoFactorCodeSchema,
  type SecretSealer,
} from '../staffTwoFactor';

const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('authenticator codes (O4, no database)', () => {
  it('matches the RFC 6238 test values', () => {
    const at = (seconds: number) => totpCode(RFC_SECRET, totpStep(new Date(seconds * 1000)));
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(at(59)).toBe('287082');
    expect(at(1111111109)).toBe('081804');
    expect(at(1234567890)).toBe('005924');
    expect(at(20000000000)).toBe('353130');
  });

  it('round-trips base32', () => {
    for (const text of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', 'ÿ\u0000ÿ']) {
      expect(base32Decode(base32Encode(Buffer.from(text))).toString()).toBe(text);
    }
  });

  it('allows a clock 30 seconds out, no more, and never an earlier step', () => {
    const now = new Date('2026-12-19T10:00:10Z');
    const step = totpStep(now);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now)).toBeNull();
    expect(matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, step)).toBeNull();
  });

  it('takes codes the way people type them, and nothing else', () => {
    const parse = (code: unknown) => twoFactorCodeSchema.safeParse({ code });
    expect(parse('123 456').data?.code).toBe('123456');
    expect(parse('abcde-23456').data?.code).toBe('ABCDE23456');
    for (const bad of ['', '12345', '1234567', 'abcde', 123456, '<script>']) expect(parse(bad).success).toBe(false);
  });

  it('labels the app entry', () => {
    expect(otpauthUrl('ABC', 'a@b.co')).toBe('otpauth://totp/Koora%20Console%3Aa%40b.co?secret=ABC&issuer=Koora%20Console');
  });
});

describe.skipIf(!hasTestDatabase)('the console second step (O4)', () => {
  // Stands in for the app's encryption; the binding to the user is kept.
  const sealer: SecretSealer = {
    seal: (secret, userId) => ({ sealed: `${userId}|${secret}` }),
    open: (stored, userId) => {
      const [owner, secret] = (stored as { sealed: string }).sealed.split('|');
      if (owner !== userId) throw new Error('Sealed for someone else.');
      return secret!;
    },
    isStale: () => false,
  };
  const t0 = new Date('2026-12-19T10:00:00Z');
  const later = (seconds: number) => new Date(t0.getTime() + seconds * 1000);
  let orgId: string;
  let staff: { id: string; email: string; name: string | null };
  let other: { id: string; email: string; name: string | null };

  beforeAll(async () => {
    orgId = (await createTestOrg(prisma)).id;
    staff = await createTestUser(prisma, { organisationId: orgId, email: `staff-${orgId}@test.koora` });
    other = await createTestUser(prisma, { organisationId: orgId, email: `other-${orgId}@test.koora` });
  });
  beforeEach(async () => {
    await prisma.staffTwoFactor.deleteMany({ where: { userId: { in: [staff.id, other.id] } } });
    await prisma.adminAuditEvent.deleteMany({ where: { actorId: { in: [staff.id, other.id] } } });
  });
  afterAll(async () => {
    await prisma.adminAuditEvent.deleteMany({ where: { actorId: { in: [staff.id, other.id] } } });
    await prisma.user.deleteMany({ where: { organisationId: orgId } });
    await deleteTestOrg(prisma, orgId);
  });

  const codeAt = (secret: string, now: Date) => totpCode(secret, totpStep(now));
  const wrongFor = (secret: string, now: Date) => {
    const near = [-1, 0, 1].map((d) => totpCode(secret, totpStep(now) + d));
    return ['000000', '111111', '222222', '333333'].find((c) => !near.includes(c))!;
  };
  async function enrol() {
    const { secret } = await startTwoFactorSetup(staff, sealer, t0);
    const pass = await passTwoFactor(staff, 'sess_1', codeAt(secret, t0), sealer, t0);
    return { secret, pass };
  }
  const logged = async () =>
    (await prisma.adminAuditEvent.findMany({ where: { actorId: staff.id }, orderBy: { createdAt: 'asc' } })).map((e) => e.action);

  it('confirms with the first right code and gives ten backup codes, stored hashed', async () => {
    const { secret } = await startTwoFactorSetup(staff, sealer, t0);
    expect(await hasAuthenticator(staff.id)).toBe(false);
    const pass = await passTwoFactor(staff, 'sess_1', codeAt(secret, t0), sealer, t0);
    expect(await hasAuthenticator(staff.id)).toBe(true);
    expect(new Set(pass.backupCodes).size).toBe(10);
    expect(pass.backupCodes![0]).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    const row = await prisma.staffTwoFactor.findUniqueOrThrow({ where: { userId: staff.id } });
    expect(row.backupCodes).not.toContain(pass.backupCodes![0]!.replace('-', ''));
    expect(await logged()).toEqual(['two_factor.set_up']);
  });

  it('replaces an unfinished set-up but never a confirmed one', async () => {
    const first = await startTwoFactorSetup(staff, sealer, t0);
    const second = await startTwoFactorSetup(staff, sealer, later(1));
    const old = codeAt(first.secret, t0);
    if (old !== codeAt(second.secret, t0)) {
      await expect(passTwoFactor(staff, 'sess_1', old, sealer, later(2))).rejects.toMatchObject({ status: 422 });
    }
    await passTwoFactor(staff, 'sess_1', codeAt(second.secret, t0), sealer, later(2));
    await expect(startTwoFactorSetup(staff, sealer, later(3))).rejects.toMatchObject({ status: 409 });
    const row = await prisma.staffTwoFactor.findUniqueOrThrow({ where: { userId: staff.id } });
    expect(sealer.open(row.secret, staff.id)).toBe(second.secret);
  });

  it('needs a set-up before a code', async () => {
    await expect(passTwoFactor(staff, 'sess_1', '123456', sealer, t0)).rejects.toMatchObject({ status: 409 });
  });

  it('opens the console for that person, sign-in session and 12 hours only', async () => {
    const { pass } = await enrol();
    expect(await hasPassedTwoFactor(staff.id, 'sess_1', pass.token, later(60))).toBe(true);
    expect(await hasPassedTwoFactor(staff.id, 'sess_2', pass.token, later(60))).toBe(false);
    expect(await hasPassedTwoFactor(other.id, 'sess_1', pass.token, later(60))).toBe(false);
    expect(await hasPassedTwoFactor(staff.id, 'sess_1', 'guess', later(60))).toBe(false);
    expect(await hasPassedTwoFactor(staff.id, 'sess_1', undefined, later(60))).toBe(false);
    expect(await hasPassedTwoFactor(staff.id, null, pass.token, later(60))).toBe(false);
    expect(await hasPassedTwoFactor(staff.id, 'sess_1', pass.token, later(CONSOLE_SESSION_MS / 1000))).toBe(false);
  });

  it('accepts each code once, even when sent twice together', async () => {
    const { secret } = await enrol();
    await expect(passTwoFactor(staff, 'sess_2', codeAt(secret, t0), sealer, later(5))).rejects.toMatchObject({ status: 422 });
    const now = later(60);
    const both = await Promise.allSettled([1, 2].map(() => passTwoFactor(staff, 'sess_2', codeAt(secret, now), sealer, now)));
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('accepts each backup code once', async () => {
    const { pass } = await enrol();
    const code = pass.backupCodes![3]!.replace('-', '');
    const next = await passTwoFactor(staff, 'sess_2', code, sealer, later(60));
    expect(next.backupCodes).toBeUndefined();
    expect(await hasPassedTwoFactor(staff.id, 'sess_2', next.token, later(61))).toBe(true);
    await expect(passTwoFactor(staff, 'sess_3', code, sealer, later(90))).rejects.toMatchObject({ status: 422 });
  });

  it('locks for 15 minutes on the fifth wrong code, refusing right ones too', async () => {
    const { secret } = await enrol();
    const now = later(60);
    for (let i = 0; i < 4; i += 1) {
      await expect(passTwoFactor(staff, 's', wrongFor(secret, now), sealer, now)).rejects.toMatchObject({ status: 422 });
    }
    await expect(passTwoFactor(staff, 's', wrongFor(secret, now), sealer, now)).rejects.toMatchObject({ status: 429 });
    await expect(passTwoFactor(staff, 's', codeAt(secret, now), sealer, now)).rejects.toMatchObject({ status: 429 });
    expect(await logged()).toEqual(['two_factor.set_up', 'two_factor.locked']);
    const after = later(60 + 15 * 60);
    expect((await passTwoFactor(staff, 's', codeAt(secret, after), sealer, after)).token).toBeTruthy();
  });

  it('gives no extra guesses to codes sent together', async () => {
    const { secret } = await enrol();
    const now = later(60);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => passTwoFactor(staff, 's', wrongFor(secret, now), sealer, now)),
    );
    const checked = results.filter((r) => r.status === 'rejected' && (r.reason as { status: number }).status === 422);
    expect(checked.length).toBeLessThanOrEqual(4);
    expect((await prisma.staffTwoFactor.findUniqueOrThrow({ where: { userId: staff.id } })).lockedUntil).not.toBeNull();
  });

  it('a right code clears earlier wrong ones', async () => {
    const { secret } = await enrol();
    const now = later(60);
    await expect(passTwoFactor(staff, 's', wrongFor(secret, now), sealer, now)).rejects.toMatchObject({ status: 422 });
    await passTwoFactor(staff, 's', codeAt(secret, now), sealer, now);
    expect((await prisma.staffTwoFactor.findUniqueOrThrow({ where: { userId: staff.id } })).failedAttempts).toBe(0);
  });

  it('a reset ends console sessions', async () => {
    const { pass } = await enrol();
    await prisma.staffTwoFactor.delete({ where: { userId: staff.id } });
    expect(await hasPassedTwoFactor(staff.id, 'sess_1', pass.token, later(60))).toBe(false);
    expect(await hasAuthenticator(staff.id)).toBe(false);
  });
});
