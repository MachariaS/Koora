import { NextRequest, NextResponse } from 'next/server';
import { rejectVersion } from '@koora/agent';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const version = await rejectVersion(user.organisationId, id);
    await audit(user, 'agent.reject', { type: 'version', id, label: version.summary }, {
      request: version.prompt.slice(0, 200),
    });
    return NextResponse.json({ version });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
