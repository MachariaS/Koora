import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, queue, audit, preview, encrypt } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    dataSource: { create: vi.fn() },
    importRun: { create: vi.fn(), update: vi.fn() },
  },
  queue: { add: vi.fn() },
  audit: vi.fn(),
  preview: vi.fn(),
  encrypt: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', () => ({ prisma: db, recordActivation: vi.fn() }));
vi.mock('@koora/agent', () => ({ VersionError: class extends Error {}, TeamError: class extends Error {}, canEdit: () => true }));
vi.mock('@/lib/queues', async () => (await import('@/lib/testing/queueMock')).queueMock(() => queue));
vi.mock('@/lib/audit', () => ({ audit }));
vi.mock('@koora/connectors', () => {
  class RestApiError extends Error {
    suggestions: string[];
    constructor(message: string, suggestions: string[] = []) {
      super(message);
      this.suggestions = suggestions;
    }
  }
  return { previewRestApi: preview, encryptCredentials: encrypt, RestApiError };
});

import { RestApiError } from '@koora/connectors';
import { POST } from '../route';

const body = {
  name: 'Payroll',
  url: 'https://api.example.com/v1/people',
  auth: { type: 'bearer', token: 'secret-token' },
  rowsPath: 'data',
  pagination: { type: 'page', param: 'page', start: 1, sizeParam: 'per_page', size: 100 },
};
const call = (b: unknown = body) =>
  POST(new NextRequest('http://localhost/api/connectors/rest-api/connect', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.dataSource.create.mockResolvedValue({ id: 'ds1' });
  db.importRun.create.mockResolvedValue({ id: 'run1' });
  preview.mockResolvedValue({ columns: ['id', 'name'], sampleRows: [] });
  encrypt.mockReturnValue({ encrypted: true });
});

describe('POST /api/connectors/rest-api/connect', () => {
  it('checks the API, stores the settings encrypted for this organisation and reads the rows for mapping', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ dataSourceId: 'ds1', importRunId: 'run1' });

    const creds = { url: body.url, auth: body.auth, rowsPath: 'data', pagination: body.pagination };
    expect(preview).toHaveBeenCalledWith(creds);
    expect(encrypt).toHaveBeenCalledWith(creds, 'org1');
    expect(db.dataSource.create.mock.calls[0]![0].data).toEqual({
      organisationId: 'org1',
      name: 'Payroll',
      kind: 'REST_API',
      status: 'PENDING',
      credentials: { encrypted: true },
    });
    expect(db.importRun.create.mock.calls[0]![0].data).toMatchObject({ dataSourceId: 'ds1', status: 'QUEUED', metadata: { fileName: 'Payroll', sheet: true } });
    expect(queue.add).toHaveBeenCalledWith('parse-import', { importRunId: 'run1', organisationId: 'org1' }, {});
  });

  it('keeps the key out of the audit log', async () => {
    await call();
    expect(audit).toHaveBeenCalledWith(expect.anything(), 'source.connect', { type: 'source', id: 'ds1', label: 'Payroll' }, {
      kind: 'REST API',
      host: 'api.example.com',
      auth: 'bearer',
      columns: 2,
    });
    expect(JSON.stringify(audit.mock.calls)).not.toContain('secret-token');
  });

  it('is named after the site when no name is given', async () => {
    await call({ ...body, name: '' });
    expect(db.dataSource.create.mock.calls[0]![0].data.name).toBe('api.example.com');
  });

  it('says what is wrong with the settings, with the lists found, and saves nothing', async () => {
    preview.mockRejectedValue(new RestApiError('There is no list of rows at "data".', ['results.items']));
    const res = await call();
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'There is no list of rows at "data".', suggestions: ['results.items'] });
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });

  it('refuses settings that do not make sense before asking the API anything', async () => {
    for (const bad of [
      { ...body, url: 'http://api.example.com' },
      { ...body, auth: { type: 'header', name: 'Host', value: 'x' } },
      { ...body, auth: { type: 'bearer', token: '' } },
      { ...body, pagination: { type: 'cursor', param: 'c', cursorPath: '' } },
      { ...body, pagination: { type: 'magic' } },
      { ...body, rowsPath: 'data items' },
    ]) {
      expect((await call(bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(preview).not.toHaveBeenCalled();
  });

  it('marks the import failed when it cannot be queued, so it can be started again', async () => {
    queue.add.mockRejectedValue(new Error('redis down'));
    expect((await call()).status).toBe(200);
    expect(db.importRun.update).toHaveBeenCalledWith({
      where: { id: 'run1' },
      data: expect.objectContaining({ status: 'FAILED', errorLog: ['The import could not be queued. Start it again.'] }),
    });
  });

  it('is for Owners and Admins only', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'MEMBER' });
    expect((await call()).status).toBe(403);
    expect(preview).not.toHaveBeenCalled();
  });
});
