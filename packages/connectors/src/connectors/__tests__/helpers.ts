import { vi } from 'vitest';
import type { DataSource, DataSourceKind } from '@prisma/client';
import { prisma } from '@koora/db';
import { createTestOrg } from '@koora/db/src/testing';
import { encryptCredentials } from '../../lib/credentials';

export function jsonResponse(body: unknown, init: { status?: number; link?: string } = {}): Response {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (init.link) headers.set('link', init.link);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

/**
 * Stubs global fetch with a router: the first route whose pattern matches the
 * URL answers. Unmatched URLs fail the test loudly.
 */
export function stubFetch(routes: Array<[RegExp, () => Response | Promise<Response>]>) {
  const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const route = routes.find(([pattern]) => pattern.test(url));
    if (!route) throw new Error(`Unexpected fetch: ${url}`);
    return route[1]();
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** An organisation plus a data source holding sealed credentials. */
export async function createSource(kind: DataSourceKind, credentials: unknown): Promise<DataSource> {
  const org = await createTestOrg(prisma, `${kind} connector test`);
  return prisma.dataSource.create({
    data: {
      organisationId: org.id,
      name: `${kind} source`,
      kind,
      credentials: encryptCredentials(credentials, org.id),
    },
  });
}

/** Confirms a mapping canonicalField → sourceField for each pair. */
export async function confirmMappings(dataSourceId: string, mappings: Record<string, string>) {
  await prisma.fieldMapping.createMany({
    data: Object.entries(mappings).map(([canonicalField, sourceField]) => ({
      dataSourceId,
      canonicalField,
      sourceField,
      confirmedByUser: true,
      confidence: 1,
    })),
  });
}
