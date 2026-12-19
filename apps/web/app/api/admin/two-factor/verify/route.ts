import { NextRequest, NextResponse } from 'next/server';
import { PlatformError, passTwoFactor, twoFactorCodeSchema } from '@koora/agent';
import { requireStaffSession } from '@/lib/platform';
import { CONSOLE_COOKIE, consoleCookieOptions, staffSecretSealer } from '@/lib/consoleSession';

/** Checks an authenticator or backup code and opens the console for this sign-in session (O4). */
export async function POST(request: NextRequest) {
  const session = await requireStaffSession();
  if (session instanceof NextResponse) return session;
  const parsed = twoFactorCodeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Enter the six digits from your app, or a backup code.' }, { status: 422 });
  }
  try {
    const pass = await passTwoFactor(session.staff, session.clerkSessionId, parsed.data.code, staffSecretSealer);
    const res = NextResponse.json({ backupCodes: pass.backupCodes ?? null }, { headers: { 'Cache-Control': 'no-store' } });
    res.cookies.set(CONSOLE_COOKIE, pass.token, consoleCookieOptions(pass.expiresAt));
    return res;
  } catch (err) {
    if (err instanceof PlatformError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
