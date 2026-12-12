import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { VersionError } from '@koora/agent';

export interface SessionUser {
  id: string;
  organisationId: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER';
}

/** The signed-in user with an organisation, or the response to send instead. */
export async function requireOrgUser(): Promise<SessionUser | NextResponse> {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }
  return { id: user.id, organisationId: user.organisationId, role: user.role };
}

/** Maps a VersionError to its response; rethrows anything else. */
export function versionErrorResponse(err: unknown): NextResponse {
  if (err instanceof VersionError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  throw err;
}
