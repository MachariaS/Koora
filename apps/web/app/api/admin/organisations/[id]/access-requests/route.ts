import { NextRequest, NextResponse } from 'next/server';
import { SUPPORT_SCOPES, requestSupportAccess, supportRequestSchema } from '@koora/agent';
import { adminErrorResponse } from '@/lib/console';
import { escapeHtml, sendEmail } from '@/lib/email';
import { requirePlatformUser } from '@/lib/platform';
import { SITE_URL } from '@/lib/site';
import { parseBody } from '@/lib/validation';

/**
 * Asks an organisation for support access (O6) and emails its Owner and
 * Admins. Approval happens in the organisation's own Settings → Security.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePlatformUser();
  if (staff instanceof NextResponse) return staff;
  const { id } = await params;
  const parsed = await parseBody(request, supportRequestSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const { request: accessRequest, organisationName, recipients } = await requestSupportAccess(staff, id, parsed.data);
    const url = `${SITE_URL}/settings?tab=security`;
    const scope = SUPPORT_SCOPES[parsed.data.scope].label;
    const email = await sendEmail({
      to: recipients,
      subject: `Koora Support is asking for access to ${organisationName}`,
      text: [
        `Koora Support has asked for ${scope} access to ${organisationName}.`,
        '',
        `Why: ${parsed.data.reason}`,
        '',
        `Nothing changes until an Owner or Admin gives access. To review the request, open ${url}`,
      ].join('\n'),
      html: `<p>Koora Support has asked for <strong>${escapeHtml(scope)}</strong> access to ${escapeHtml(organisationName)}.</p>
<p>Why: ${escapeHtml(parsed.data.reason)}</p>
<p>Nothing changes until an Owner or Admin gives access. <a href="${escapeHtml(url)}">Review the request</a>.</p>`,
    });
    return NextResponse.json({ request: accessRequest, emailed: email.sent }, { status: 201 });
  } catch (err) {
    return adminErrorResponse(err);
  }
}
