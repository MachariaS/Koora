import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptCredentials, greenhouseConnector } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { importQueueReady, queueDownResponse, startFirstSync } from '@/lib/queues';

const connectSchema = z.object({
  apiKey: z.string().trim().min(1, 'apiKey is required.'),
  name: z.string().trim().optional(),
});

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

  const parsed = await parseBody(request, connectSchema);
  if ('error' in parsed) return parsed.error;
  const { apiKey, name } = parsed.data;

  const result = await greenhouseConnector.connect({ apiKey });
  if (!result.success) {
    return NextResponse.json({ error: result.error ?? 'Invalid API key.' }, { status: 400 });
  }

  // Nothing is saved unless the first read can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId: user.organisationId,
      name: name || 'Greenhouse',
      kind: 'GREENHOUSE',
      status: 'ACTIVE',
      credentials: encryptCredentials(result.credentials ?? {}, user.organisationId),
    },
  });
  // There are no columns to check, so the data starts coming in at once (F6).
  await startFirstSync(dataSource.id);
  await recordActivation(prisma, user.organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: dataSource.name }, { kind: 'Greenhouse' });

  return NextResponse.json({ dataSourceId: dataSource.id });
}
