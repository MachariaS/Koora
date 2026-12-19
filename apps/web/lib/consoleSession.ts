import { decryptCredentials, encryptCredentials, needsReencryption } from '@koora/connectors';
import type { SecretSealer } from '@koora/agent';

const secure = process.env.NODE_ENV === 'production';

/** The cookie proving the second step. `__Host-` keeps it to this exact host, over HTTPS. */
export const CONSOLE_COOKIE = secure ? '__Host-koora_console' : 'koora_console';

export function consoleCookieOptions(expires: Date) {
  return { httpOnly: true, secure, sameSite: 'lax' as const, path: '/', expires };
}

/** Seals authenticator secrets with CREDENTIALS_KEYS, bound to the staff member. */
export const staffSecretSealer: SecretSealer = {
  seal: (secret, userId) => encryptCredentials(secret, `staff:${userId}`),
  open: (stored, userId) => decryptCredentials<string>(stored, `staff:${userId}`),
  isStale: needsReencryption,
};
