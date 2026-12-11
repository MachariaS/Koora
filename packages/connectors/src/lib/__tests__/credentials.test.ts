import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  currentCredentialsKeyVersion,
  decryptCredentials,
  encryptCredentials,
  isEncryptedCredentials,
  needsReencryption,
} from '../credentials';

const key = () => randomBytes(32).toString('base64');
const ORG_A = 'org_a';
const ORG_B = 'org_b';
const SECRET = { apiKey: 'gh_live_123', refreshToken: '1//refresh' };

describe('connector credential encryption', () => {
  const original = process.env.CREDENTIALS_KEYS;
  let k1: string;

  beforeEach(() => {
    k1 = key();
    process.env.CREDENTIALS_KEYS = `1:${k1}`;
  });
  afterEach(() => {
    process.env.CREDENTIALS_KEYS = original;
  });

  it('round-trips a credentials object', () => {
    const sealed = encryptCredentials(SECRET, ORG_A);
    expect(isEncryptedCredentials(sealed)).toBe(true);
    expect(decryptCredentials(sealed, ORG_A)).toEqual(SECRET);
  });

  it('stores no readable secret', () => {
    const stored = JSON.stringify(encryptCredentials(SECRET, ORG_A));
    expect(stored).not.toContain('gh_live_123');
    expect(stored).not.toContain('refresh');
  });

  it('uses a fresh IV each time', () => {
    const a = encryptCredentials(SECRET, ORG_A);
    const b = encryptCredentials(SECRET, ORG_A);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it("refuses to open another organisation's credentials", () => {
    const sealed = encryptCredentials(SECRET, ORG_A);
    expect(() => decryptCredentials(sealed, ORG_B)).toThrow();
  });

  it('detects tampering', () => {
    const sealed = encryptCredentials(SECRET, ORG_A);
    const ct = Buffer.from(sealed.ct, 'base64');
    ct[0] ^= 0xff;
    expect(() => decryptCredentials({ ...sealed, ct: ct.toString('base64') }, ORG_A)).toThrow();
  });

  it('passes legacy plain JSON through and flags it for sealing', () => {
    expect(decryptCredentials(SECRET, ORG_A)).toEqual(SECRET);
    expect(needsReencryption(SECRET)).toBe(true);
    expect(needsReencryption(null)).toBe(false);
  });

  it('reads old keys after rotation and writes with the new one', () => {
    const old = encryptCredentials(SECRET, ORG_A);
    expect(needsReencryption(old)).toBe(false);

    process.env.CREDENTIALS_KEYS = `2:${key()},1:${k1}`;
    expect(currentCredentialsKeyVersion()).toBe(2);
    expect(needsReencryption(old)).toBe(true);
    expect(decryptCredentials(old, ORG_A)).toEqual(SECRET);

    const fresh = encryptCredentials(SECRET, ORG_A);
    expect(fresh.v).toBe(2);
    expect(needsReencryption(fresh)).toBe(false);
  });

  it('fails clearly when the sealing key has been removed', () => {
    const old = encryptCredentials(SECRET, ORG_A);
    process.env.CREDENTIALS_KEYS = `2:${key()}`;
    expect(() => decryptCredentials(old, ORG_A)).toThrow(/key version 1/);
  });

  it('rejects a missing or malformed key', () => {
    process.env.CREDENTIALS_KEYS = '';
    expect(() => encryptCredentials(SECRET, ORG_A)).toThrow(/not set/);
    process.env.CREDENTIALS_KEYS = `1:${randomBytes(16).toString('base64')}`;
    expect(() => encryptCredentials(SECRET, ORG_A)).toThrow(/32 bytes/);
    process.env.CREDENTIALS_KEYS = `nope`;
    expect(() => encryptCredentials(SECRET, ORG_A)).toThrow(/version/);
  });
});
