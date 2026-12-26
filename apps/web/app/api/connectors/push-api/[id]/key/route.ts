import { NextRequest, NextResponse } from 'next/server';
import { newPushKey } from '@koora/connectors';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { pushUrl } from '@/lib/pushApi';

/** A new key for a push API source (D1.3). The old key stops working at once. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;
  const { id } = await params;

  const source = await prisma.dataSource.findFirst({
    where: { id, organisationId: manager.organisationId, kind: 'PUSH_API' },
    select: { id: true, name: true, credentials: true },
  });
  if (!source) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  const { key, keyHash, keyHint } = newPushKey();
  await prisma.dataSource.update({
    where: { id },
    data: { credentials: { ...((source.credentials ?? {}) as object), keyHash, keyHint } },
  });
  await audit(manager, 'source.key', { type: 'source', id, label: source.name });

  return NextResponse.json({ url: pushUrl(id), key });
}
