import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Encryption at rest for DataSource.credentials (OAuth tokens, API keys).
 *
 * Values are sealed with AES-256-GCM and stored in the existing JSON column as
 * an envelope that records which key sealed them, so keys can be rotated.
 * The organisation ID is bound in as additional authenticated data: a sealed
 * value copied onto another organisation's row will not decrypt.
 *
 * Keys come from CREDENTIALS_KEYS, a comma-separated list of
 * `<version>:<base64 32-byte key>`. The first entry is the current key and is
 * used for all new writes; the rest are older keys kept only for reading.
 *   CREDENTIALS_KEYS="2:<new key>,1:<old key>"
 * Generate a key with: openssl rand -base64 32
 */

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

// A type alias (not an interface) so it is assignable to Prisma's JSON input type.
export type EncryptedCredentials = {
  enc: 'aes-256-gcm';
  /** Version of the key that sealed this value. */
  v: number;
  iv: string;
  tag: string;
  ct: string;
};

interface Keyring {
  current: { version: number; key: Buffer };
  byVersion: Map<number, Buffer>;
}

let cached: { raw: string; ring: Keyring } | null = null;

function loadKeyring(): Keyring {
  const raw = process.env.CREDENTIALS_KEYS?.trim() ?? '';
  if (cached && cached.raw === raw) return cached.ring;
  if (!raw) {
    throw new Error('CREDENTIALS_KEYS is not set; connector credentials cannot be encrypted or read.');
  }

  const byVersion = new Map<number, Buffer>();
  let current: Keyring['current'] | null = null;

  for (const entry of raw.split(',')) {
    const sep = entry.indexOf(':');
    const version = Number(entry.slice(0, sep).trim());
    const key = Buffer.from(entry.slice(sep + 1).trim(), 'base64');
    if (sep < 1 || !Number.isInteger(version) || version < 1) {
      throw new Error('CREDENTIALS_KEYS entries must look like "<version>:<base64 key>".');
    }
    if (key.length !== 32) {
      throw new Error(`CREDENTIALS_KEYS key version ${version} must be 32 bytes (base64 of 32 random bytes).`);
    }
    if (byVersion.has(version)) {
      throw new Error(`CREDENTIALS_KEYS lists key version ${version} twice.`);
    }
    byVersion.set(version, key);
    current ??= { version, key };
  }

  const ring = { current: current!, byVersion };
  cached = { raw, ring };
  return ring;
}

function aad(organisationId: string): Buffer {
  return Buffer.from(`koora:datasource-credentials:${organisationId}`, 'utf8');
}

export function isEncryptedCredentials(value: unknown): value is EncryptedCredentials {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    v.enc === ALGORITHM &&
    typeof v.v === 'number' &&
    typeof v.iv === 'string' &&
    typeof v.tag === 'string' &&
    typeof v.ct === 'string'
  );
}

/** Seal a credentials object for storage in DataSource.credentials. */
export function encryptCredentials(value: unknown, organisationId: string): EncryptedCredentials {
  if (!organisationId) throw new Error('encryptCredentials needs an organisationId.');
  const { current } = loadKeyring();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, current.key, iv);
  cipher.setAAD(aad(organisationId));
  const ct = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return {
    enc: ALGORITHM,
    v: current.version,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

/**
 * Open a stored credentials value. Rows written before encryption was added
 * are still plain JSON; those are returned as they are until the
 * encrypt-credentials script has sealed them.
 */
export function decryptCredentials<T>(stored: unknown, organisationId: string): T {
  if (!isEncryptedCredentials(stored)) return stored as T;

  const key = loadKeyring().byVersion.get(stored.v);
  if (!key) {
    throw new Error(`Credentials were sealed with key version ${stored.v}, which is not in CREDENTIALS_KEYS.`);
  }
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(stored.iv, 'base64'));
  decipher.setAAD(aad(organisationId));
  decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(stored.ct, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8')) as T;
}

/** True when a stored value is plain JSON or sealed with an older key. */
export function needsReencryption(stored: unknown): boolean {
  if (stored === null || stored === undefined) return false;
  if (!isEncryptedCredentials(stored)) return true;
  return stored.v !== loadKeyring().current.version;
}

/** The version of the key used for new writes. */
export function currentCredentialsKeyVersion(): number {
  return loadKeyring().current.version;
}
