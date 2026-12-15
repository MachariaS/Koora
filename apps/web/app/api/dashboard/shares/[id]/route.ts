import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { parseBody } from '@/lib/validation';
import { shareSummary, updateShareSchema } from '@/lib/shares';

// ── PATCH /api/dashboard/shares/[id] ─────────────────────────────────────────
// { revoked: true } turns a link off; { revoked: false } restores it (the undo)
// and clears a lock from wrong passwords. An expired link stays expired.

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;

  const parsed = await parseBody(request, updateShareSchema);
  if ('error' in parsed) return parsed.error;

  const existing = await prisma.shareLink.findUnique({ where: { id }, select: { organisationId: true, layout: { select: { name: true } } } });
  if (!existing || existing.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const share = await prisma.shareLink.update({
    where: { id },
    data: parsed.data.revoked ? { revokedAt: new Date() } : { revokedAt: null, failedUnlocks: 0 },
    include: { createdBy: { select: { name: true, email: true } } },
  });
  await audit(user, 'share.update', { type: 'share', id, label: existing.layout.name }, {
    change: parsed.data.revoked ? 'turned off' : 'restored',
  });
  return NextResponse.json({ share: shareSummary(share) });
}
