import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { parseBody } from '@/lib/validation';
import {
  MAX_FAILED_UNLOCKS,
  resolveShare,
  unlockCookieName,
  unlockCookieValue,
  unlockShareSchema,
  verifySharePassword,
} from '@/lib/shares';

const UNAVAILABLE = 'This link has expired or been turned off.';

// ── POST /api/public/share/[token]/unlock ────────────────────────────────────
// Public: checks a share link's password and sets the cookie that opens it.
// Ten wrong passwords in a row lock the link (see MAX_FAILED_UNLOCKS).

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const resolved = await resolveShare(token);
  if ('unavailable' in resolved) return NextResponse.json({ error: UNAVAILABLE }, { status: 404 });
  const { share } = resolved;
  if (!share.passwordHash) return NextResponse.json({ ok: true });

  const parsed = await parseBody(request, unlockShareSchema);
  if ('error' in parsed) return parsed.error;

  if (!(await verifySharePassword(parsed.data.password, share.passwordHash))) {
    const updated = await prisma.shareLink.update({
      where: { id: share.id },
      data: { failedUnlocks: { increment: 1 } },
      select: { failedUnlocks: true },
    });
    if (updated.failedUnlocks >= MAX_FAILED_UNLOCKS) {
      return NextResponse.json({ error: 'Too many wrong passwords. Ask the person who shared this link to restore it.' }, { status: 429 });
    }
    return NextResponse.json({ error: 'That password is not right.' }, { status: 401 });
  }

  await prisma.shareLink.update({ where: { id: share.id }, data: { failedUnlocks: 0 } });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(unlockCookieName(share.id), unlockCookieValue({ id: share.id, passwordHash: share.passwordHash }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires: share.expiresAt,
  });
  return response;
}
