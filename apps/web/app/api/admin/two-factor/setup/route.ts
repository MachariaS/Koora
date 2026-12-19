import { NextResponse } from 'next/server';
import { PlatformError, startTwoFactorSetup } from '@koora/agent';
import { requireStaffSession } from '@/lib/platform';
import { staffSecretSealer } from '@/lib/consoleSession';
import { qrDataUrl } from '@/lib/qr';

/** Starts setting up an authenticator app (O4). Refused once one is confirmed. */
export async function POST() {
  const session = await requireStaffSession();
  if (session instanceof NextResponse) return session;
  try {
    const { secret, url } = await startTwoFactorSetup(session.staff, staffSecretSealer);
    return NextResponse.json({ secret, qr: qrDataUrl(url) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof PlatformError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
