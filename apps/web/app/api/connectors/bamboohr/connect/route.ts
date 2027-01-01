import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { bamboohrConnector, encryptCredentials } from '@koora/connectors';
import { prisma, recordActivation } from '@koora/db';
import { parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { importQueueReady, queueDownResponse, startFirstSync } from '@/lib/queues';

const connectSchema = z
  .object({
    subdomain: z
      .string()
      .trim()
      .toLowerCase()
      .transform((s) => s.replace(/^https?:\/\//, '').replace(/\.bamboohr\.com.*$/, ''))
      .pipe(z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'Enter your BambooHR subdomain, the part before .bamboohr.com.')),
    apiKey: z.string().trim().min(1, 'apiKey is required.').max(200),
    name: z.string().trim().max(100).optional(),
  })
  .strict();

/** Connects BambooHR (F4.4) with a subdomain and API key, and starts reading it. Owners and Admins only. */
export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const parsed = await parseBody(request, connectSchema);
  if ('error' in parsed) return parsed.error;
  const { subdomain, apiKey, name } = parsed.data;

  const result = await bamboohrConnector.connect({ subdomain, apiKey });
  if (!result.success) {
    return NextResponse.json({ error: result.error ?? 'BambooHR did not accept that subdomain and API key.' }, { status: 400 });
  }

  // Nothing is saved unless the first read can be queued (K1).
  if (!(await importQueueReady())) return queueDownResponse();

  const dataSource = await prisma.dataSource.create({
    data: {
      organisationId: manager.organisationId,
      name: name || 'BambooHR',
      kind: 'BAMBOOHR',
      status: 'ACTIVE',
      credentials: encryptCredentials(result.credentials ?? {}, manager.organisationId),
    },
  });
  // There are no columns to check, so the data starts coming in at once (F6).
  await startFirstSync(dataSource.id);
  await recordActivation(prisma, manager.organisationId, 'SOURCE_CONNECTED');
  await audit(manager, 'source.connect', { type: 'source', id: dataSource.id, label: dataSource.name }, { kind: 'BambooHR' });

  return NextResponse.json({ dataSourceId: dataSource.id });
}
