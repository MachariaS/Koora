import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { airtableConnector, encryptCredentials } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { airtableConnectSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }

  const parsed = await parseBody(request, airtableConnectSchema);
  if ('error' in parsed) return parsed.error;
  const { apiKey, baseId, tableIdOrName, name } = parsed.data;

  const result = await airtableConnector.connect({ apiKey, baseId, tableIdOrName });
  if (!result.success) {
    return NextResponse.json({ error: result.error ?? 'Invalid token, base, or table.' }, { status: 400 });
  }

  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId: user.organisationId,
      name: name || 'Airtable',
      kind: 'AIRTABLE',
      status: 'ACTIVE',
      credentials: encryptCredentials(result.credentials, user.organisationId),
    },
  });
  await recordActivation(prisma, user.organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: dataSource.name }, { kind: 'Airtable' });

  return NextResponse.json({ dataSourceId: dataSource.id });
}
