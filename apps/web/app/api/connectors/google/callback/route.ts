import { auth } from '@clerk/nextjs/server';
import { type NextRequest, NextResponse } from 'next/server';
import { encryptCredentials, makeOAuth2Client } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { verifyOAuthState } from '@/lib/oauthState';
import { getImportQueue, IMPORT_JOB_OPTIONS } from '@/lib/queues';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

export async function GET(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.redirect(new URL('/sign-in', request.url));

  const { searchParams } = request.nextUrl;
  const code = searchParams.get('code');
  const stateRaw = searchParams.get('state');
  const errorParam = searchParams.get('error');

  if (errorParam) {
    return NextResponse.redirect(
      new URL(`/data-sources?error=${encodeURIComponent(errorParam)}`, request.url),
    );
  }
  if (!code || !stateRaw) {
    return NextResponse.redirect(new URL('/data-sources?error=missing_code', request.url));
  }

  // Verify HMAC-signed state — prevents CSRF and state tampering
  const verified = verifyOAuthState(stateRaw, clerkId);
  if (!verified.valid) {
    return NextResponse.redirect(new URL('/data-sources?error=invalid_state', request.url));
  }
  const { spreadsheetId } = verified;

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.redirect(new URL('/data-sources?error=no_org', request.url));
  }

  try {
    const oauth2 = makeOAuth2Client();
    const { tokens } = await oauth2.getToken(code);

    const dataSource = await prisma.dataSource.create({
      data: {
        organisationId: user.organisationId,
        name: `Google Sheets — ${spreadsheetId}`,
        kind: 'GOOGLE_SHEETS',
        status: 'PENDING',
        credentials: encryptCredentials(
          {
            spreadsheetId,
            accessToken: tokens.access_token ?? '',
            refreshToken: tokens.refresh_token ?? '',
            tokenExpiry: tokens.expiry_date ?? Date.now() + 3_600_000,
          },
          user.organisationId,
        ),
      },
    });
    await recordActivation(prisma, user.organisationId, 'SOURCE_CONNECTED');
    await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: dataSource.name }, {
      kind: 'Google Sheets',
    });

    // Kick off column detection right away so the mapping prompt is ready
    // by the time the user lands back on the Data Sources page.
    await getImportQueue().add('detect-columns', { dataSourceId: dataSource.id }, IMPORT_JOB_OPTIONS);
  } catch (err) {
    console.error('[google/callback] token exchange failed:', (err as Error).message);
    return NextResponse.redirect(new URL('/data-sources?error=token_exchange', request.url));
  }

  return NextResponse.redirect(new URL('/data-sources?connected=google', request.url));
}
