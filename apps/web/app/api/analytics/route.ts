import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { analyticsResponse } from '@/lib/analytics';
import { accessForRole } from '@koora/analytics';

// ── GET /api/analytics ────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked to this account.' }, { status: 400 });
  }
  const { organisationId } = user;
  // Restricted fields (F3.6) only for Owners and Admins.
  const access = accessForRole(user.role);

  return analyticsResponse(organisationId, access, request.nextUrl.searchParams);
}
