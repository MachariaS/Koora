import { NextRequest, NextResponse } from 'next/server';
import { rejectVersion } from '@koora/agent';
import { requireOrgUser, versionErrorResponse } from '@/lib/agent/session';

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    return NextResponse.json({ version: await rejectVersion(user.organisationId, id) });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
