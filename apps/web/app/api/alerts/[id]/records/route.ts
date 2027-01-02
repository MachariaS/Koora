import { NextRequest, NextResponse } from 'next/server';
import { alertRecords } from '@koora/agent';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';

/** The records an alert counted (A1). They name people, so only Owners and Admins get them. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    return NextResponse.json(await alertRecords(user.organisationId, id));
  } catch (err) {
    return versionErrorResponse(err);
  }
}
