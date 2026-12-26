import { NextRequest, NextResponse } from 'next/server';
import { newPushKey, type PushApiCredentials } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { pushUrl } from '@/lib/pushApi';
import { parseBody, pushApiConnectSchema } from '@/lib/validation';

/**
 * Makes a push API source (D1.3): an address and a key that the organisation's
 * own systems send rows to. The key is returned once; only its hash is kept.
 */
export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const { organisationId } = manager;

  const parsed = await parseBody(request, pushApiConnectSchema);
  if ('error' in parsed) return parsed.error;
  const { name } = parsed.data;

  const { key, keyHash, keyHint } = newPushKey();
  const credentials: PushApiCredentials = { keyHash, keyHint };
  const dataSource = await prisma.dataSource.create({
    data: { organisationId, name, kind: 'PUSH_API', status: 'PENDING', credentials: { ...credentials } },
    select: { id: true },
  });

  await recordActivation(prisma, organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: name }, { kind: 'Push API' });

  return NextResponse.json({ dataSourceId: dataSource.id, url: pushUrl(dataSource.id), key });
}
