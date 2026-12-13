import { NextRequest, NextResponse } from 'next/server';
import { MEMBER_ACCESS } from '@koora/analytics';
import { analyticsResponse } from '@/lib/analytics';
import { resolveShare, shareUnlocked, unlockCookieName } from '@/lib/shares';
import { analyticsParams, currentFilters, SHARE_HIDDEN_WIDGETS } from '@/lib/widgets/query';

// ── GET /api/public/share/[token]/widgets/[widgetId] ─────────────────────────
// Public: the data for one widget of a shared dashboard. The query is built on
// the server from the stored layout and the filters saved with the link, so a
// link holder can read only what the dashboard shows, and always with Member
// access: a restricted field is refused like it is for a Member.

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string; widgetId: string }> }) {
  const { token, widgetId } = await params;
  const resolved = await resolveShare(token);
  if ('unavailable' in resolved) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  const { share } = resolved;
  if (!shareUnlocked(share, request.cookies.get(unlockCookieName(share.id))?.value)) {
    return NextResponse.json({ error: 'This link needs a password.' }, { status: 401 });
  }

  const widget = share.widgets.find((w) => w.id === widgetId);
  if (!widget || SHARE_HIDDEN_WIDGETS[widget.widgetType]) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const query = analyticsParams(widget.widgetType, widget.config ?? {}, currentFilters(share.filters));
  if (!query) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return analyticsResponse(share.organisationId, MEMBER_ACCESS, query);
}
