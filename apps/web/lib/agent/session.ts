import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { TeamError, VersionError, canEdit } from '@koora/agent';

export interface SessionUser {
  id: string;
  organisationId: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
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

export const MANAGERS_ONLY = 'Only Owners and Admins can do this.';

/**
 * The signed-in Owner or Admin (F3.6), or the response to send instead: 403
 * for a Member. Guards every change to data sources, imports, organisation
 * settings and the team.
 */
export async function requireManager(): Promise<SessionUser | NextResponse> {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  if (user.role !== 'OWNER' && user.role !== 'ADMIN') {
    return NextResponse.json({ error: MANAGERS_ONLY }, { status: 403 });
  }
  return user;
}

export const VIEWERS_READ_ONLY = 'Viewers can look at dashboards but not change them. Ask an Admin for the Member role.';

/** The 403 a Viewer gets for anything that changes a dashboard or runs the agent (O3). */
export function viewerForbidden(): NextResponse {
  return NextResponse.json({ error: VIEWERS_READ_ONLY }, { status: 403 });
}

/**
 * The signed-in Owner, Admin or Member, or the response to send instead: 403
 * for a Viewer (O3). Guards building dashboards and using the agent.
 */
export async function requireEditor(): Promise<SessionUser | NextResponse> {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  if (!canEdit(user.role)) return viewerForbidden();
  return user;
}

/** Maps a VersionError to its response; rethrows anything else. */
export function versionErrorResponse(err: unknown): NextResponse {
  if (err instanceof VersionError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  throw err;
}

/** Maps a TeamError (F3.6) to its response; rethrows anything else. */
export function teamErrorResponse(err: unknown): NextResponse {
  if (err instanceof TeamError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  throw err;
}
