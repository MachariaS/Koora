import { createHmac, randomBytes } from 'crypto';

const SECRET = process.env.CLERK_SECRET_KEY ?? 'dev-fallback-secret';
const TTL_MS = 10 * 60 * 1000; // 10 minutes

interface OAuthStatePayload {
  spreadsheetId: string;
  clerkId: string;
  nonce: string;
  exp: number;
}

export function createOAuthState(spreadsheetId: string, clerkId: string): string {
  const payload: OAuthStatePayload = {
    spreadsheetId,
    clerkId,
    nonce: randomBytes(16).toString('hex'),
    exp: Date.now() + TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyOAuthState(
  state: string,
  clerkId: string,
): { valid: false } | { valid: true; spreadsheetId: string } {
  try {
    const dot = state.lastIndexOf('.');
    if (dot === -1) return { valid: false };
    const encoded = state.slice(0, dot);
    const sig = state.slice(dot + 1);
    const expectedSig = createHmac('sha256', SECRET).update(encoded).digest('base64url');
    // Constant-time comparison
    if (sig.length !== expectedSig.length) return { valid: false };
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
    if (diff !== 0) return { valid: false };

    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString()) as OAuthStatePayload;
    if (payload.clerkId !== clerkId) return { valid: false };
    if (Date.now() > payload.exp) return { valid: false };
    return { valid: true, spreadsheetId: payload.spreadsheetId };
  } catch {
    return { valid: false };
  }
}
