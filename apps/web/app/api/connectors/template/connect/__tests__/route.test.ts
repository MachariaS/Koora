import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireManager, previewRestApi, findTemplate, db, addImportJob, importQueueReady, audit } = vi.hoisted(() => ({
  requireManager: vi.fn(),
  previewRestApi: vi.fn(),
  findTemplate: vi.fn(),
  db: { dataSource: { create: vi.fn() } },
  addImportJob: vi.fn(),
  importQueueReady: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@/lib/agent/session', async () => ({ ...(await vi.importActual<object>('@/lib/agent/session')), requireManager }));
vi.mock('@koora/connectors', async () => ({
  ...(await vi.importActual<object>('@koora/connectors')),
  previewRestApi,
  findTemplate,
  encryptCredentials: (c: unknown, org: string) => ({ sealed: c, org }),
}));
vi.mock('@koora/db', async () => ({ ...(await vi.importActual<object>('@koora/db')), prisma: db, recordActivation: vi.fn() }));
vi.mock('@/lib/queues', () => ({ addImportJob, importQueueReady, queueDownResponse: () => NextResponse.json({ error: 'down' }, { status: 503 }) }));
vi.mock('@/lib/audit', () => ({ audit }));

import { HR_TEMPLATES, RestApiError } from '@koora/connectors';
import { POST } from '../route';

const template = HR_TEMPLATES[0]!;
const keys = Object.fromEntries(template.keys.map((k) => [k.id, 'secret-value']));
const req = (body: unknown) =>
  new NextRequest('http://localhost/api/connectors/template/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  requireManager.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  findTemplate.mockReturnValue({ ...template, live: true });
  previewRestApi.mockResolvedValue({ columns: [], sampleRows: [] });
  importQueueReady.mockResolvedValue(true);
  db.dataSource.create.mockResolvedValue({ id: 'ds1', name: template.name });
});

describe('POST /api/connectors/template/connect (F12)', () => {
  it('seals the keys, maps the columns itself and starts the first sync', async () => {
    const res = await POST(req({ template: template.id, keys }));
    expect(await res.json()).toEqual({ dataSourceId: 'ds1' });
    const { data } = db.dataSource.create.mock.calls[0]![0];
    expect(data).toMatchObject({ organisationId: 'org1', kind: 'REST_API', name: template.name, credentials: { org: 'org1', sealed: { template: template.id, url: template.url } } });
    expect(data.fieldMappings.create).toHaveLength(Object.keys(template.fields).length);
    expect(data.fieldMappings.create.every((m: { confirmedByUser: boolean }) => m.confirmedByUser)).toBe(true);
    expect(addImportJob).toHaveBeenCalledWith('connector-sync', { dataSourceId: 'ds1' });
    expect(JSON.stringify(audit.mock.calls)).not.toContain('secret-value');
  });

  it('refuses a system that is not live, a missing key and a refused sign-in, and saves nothing', async () => {
    findTemplate.mockReturnValueOnce({ ...template, live: false });
    expect((await POST(req({ template: template.id, keys }))).status).toBe(404);
    expect((await POST(req({ template: template.id, keys: {} }))).status).toBe(422);
    previewRestApi.mockRejectedValueOnce(new RestApiError('The API refused the sign-in (401).'));
    expect((await POST(req({ template: template.id, keys }))).status).toBe(422);
    importQueueReady.mockResolvedValueOnce(false);
    expect((await POST(req({ template: template.id, keys }))).status).toBe(503);
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('is for Owners and Admins only', async () => {
    requireManager.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }));
    expect((await POST(req({ template: template.id, keys }))).status).toBe(403);
  });
});
