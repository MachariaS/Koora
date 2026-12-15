import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { isFeatureEnabled } from '@koora/agent';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { parseBody } from '@/lib/validation';
import { createShareSchema, hashSharePassword, newShareToken, shareSummary } from '@/lib/shares';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The organisation's layout, or null: sharing works on any dashboard of the caller's organisation. */
async function orgLayout(layoutId: string, organisationId: string) {
  const layout = await prisma.dashboardLayout.findUnique({ where: { id: layoutId }, select: { id: true, organisationId: true, name: true } });
  return layout && layout.organisationId === organisationId ? layout : null;
}

// ── GET /api/dashboard/layouts/[id]/shares ───────────────────────────────────
// Every share link of this dashboard, newest first. Owners and Admins only.

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  if (!(await orgLayout(id, user.organisationId))) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const shares = await prisma.shareLink.findMany({
    where: { layoutId: id, organisationId: user.organisationId },
    orderBy: { createdAt: 'desc' },
    include: { createdBy: { select: { name: true, email: true } } },
  });
  return NextResponse.json({ shares: shares.map((s) => shareSummary(s)) });
}

// ── POST /api/dashboard/layouts/[id]/shares ──────────────────────────────────
// Creates a read-only link. The URL carries the token and is returned only here.

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  const layout = await orgLayout(id, user.organisationId);
  if (!layout) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  if (!(await isFeatureEnabled(user.organisationId, 'share_links'))) {
    return NextResponse.json({ error: 'Share links are turned off for this organisation.' }, { status: 403 });
  }

  const parsed = await parseBody(request, createShareSchema);
  if ('error' in parsed) return parsed.error;
  const { expiresInDays, password, filters } = parsed.data;

  const { token, tokenHash } = newShareToken();
  const share = await prisma.shareLink.create({
    data: {
      organisationId: user.organisationId,
      layoutId: id,
      createdByUserId: user.id,
      tokenHash,
      passwordHash: password ? await hashSharePassword(password) : null,
      filters,
      expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
    },
    include: { createdBy: { select: { name: true, email: true } } },
  });

  await audit(user, 'share.create', { type: 'share', id: share.id, label: layout.name }, {
    expiresInDays,
    password: Boolean(password),
  });
  const url = new URL(`/share/${token}`, request.url).toString();
  return NextResponse.json({ share: shareSummary(share), url }, { status: 201 });
}
