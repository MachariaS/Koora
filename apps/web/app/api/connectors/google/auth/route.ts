import { auth } from '@clerk/nextjs/server';
import { type NextRequest, NextResponse } from 'next/server';
import { makeOAuth2Client } from '@koora/connectors';
import { createOAuthState } from '@/lib/oauthState';
import { requireManager } from '@/lib/agent/session';

const VALID_SHEET_ID = /^[a-zA-Z0-9_-]{20,60}$/;

export async function GET(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Accept either the bare ID or a full Google Sheets URL (…/d/<id>/edit).
  const raw = request.nextUrl.searchParams.get('spreadsheetId')?.trim() ?? '';
  const spreadsheetId = raw.match(/\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? raw;
  if (!spreadsheetId) {
    return NextResponse.json({ error: 'spreadsheetId is required' }, { status: 400 });
  }
  if (!VALID_SHEET_ID.test(spreadsheetId)) {
    return NextResponse.json({ error: 'Invalid spreadsheetId format' }, { status: 400 });
  }

  const oauth2 = makeOAuth2Client();
  const state = createOAuthState(spreadsheetId, clerkId);
  const authUrl = oauth2.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    prompt: 'consent',
    state,
  });

  return NextResponse.redirect(authUrl);
}
