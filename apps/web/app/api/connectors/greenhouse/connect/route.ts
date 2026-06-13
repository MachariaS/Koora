import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { greenhouseConnector } from '@talent-analytics/connectors';
import { prisma } from '@talent-analytics/db';

export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }

  const { apiKey, name } = (await request.json()) as { apiKey: string; name?: string };
  if (!apiKey?.trim()) {
    return NextResponse.json({ error: 'apiKey is required.' }, { status: 422 });
  }

  const result = await greenhouseConnector.connect({ apiKey: apiKey.trim() });
  if (!result.success) {
    return NextResponse.json({ error: result.error ?? 'Invalid API key.' }, { status: 400 });
  }

  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId: user.organisationId,
      name: name?.trim() || 'Greenhouse',
      kind: 'GREENHOUSE',
      status: 'ACTIVE',
      credentials: (result.credentials ?? {}) as Record<string, string>,
    },
  });

  return NextResponse.json({ dataSourceId: dataSource.id });
}
