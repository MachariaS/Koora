import { notFound, redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { AdminError, TeamError } from '@koora/agent';
import { getPlatformAccess, type PlatformUser } from '@/lib/platform';

/**
 * The staff member for a console page (O5): sign-in for someone signed out,
 * a 404 for everyone else without access. The console layout shows the
 * two-step verification notice; pages only need the user.
 */
export async function consoleUser(): Promise<PlatformUser> {
  const access = await getPlatformAccess();
  if (access.decision === 'signed_out') redirect('/sign-in');
  if (access.decision !== 'allowed') notFound();
  return access.user;
}

/** Maps an AdminError or TeamError to its response; rethrows anything else. */
export function adminErrorResponse(err: unknown): NextResponse {
  if (err instanceof AdminError || err instanceof TeamError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  throw err;
}

export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  return new Date(date).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
