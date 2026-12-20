import { auth } from '@clerk/nextjs/server';
import { type NextRequest, NextResponse } from 'next/server';
import { makeOAuth2Client } from '@koora/connectors';
import { createOAuthState } from '@/lib/oauthState';
import { requireManager } from '@/lib/agent/session';
import { readSpreadsheetLinks } from '@/lib/spreadsheetLinks';

export async function GET(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // One link or several (or bare IDs): one sign-in covers them all.
  const links = readSpreadsheetLinks(request.nextUrl.searchParams.get('spreadsheetId') ?? '');
  if ('error' in links) return NextResponse.json({ error: links.error }, { status: 400 });

  const oauth2 = makeOAuth2Client();
  const state = createOAuthState(links.ids, clerkId);
  const authUrl = oauth2.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    prompt: 'consent',
    state,
  });

  return NextResponse.redirect(authUrl);
}
