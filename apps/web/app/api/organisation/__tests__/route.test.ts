import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, records, storage } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    organisation: { findUnique: vi.fn() },
    importRun: { count: vi.fn() },
  },
  records: { deleteOrganisationRecords: vi.fn(), importFileKeys: vi.fn() },
  storage: { deleteImportFile: vi.fn(), listImportFiles: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'clerk_1' }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<object>('@koora/db/src/dimensions')),
  prisma: db,
  ...records,
}));
vi.mock('@koora/storage', () => ({ ...storage, uploadPrefix: (id: string) => `uploads/${id}/` }));

import { DELETE, GET } from '../route';

const del = (body: unknown) =>
  new NextRequest('http://localhost/api/organisation', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  db.organisation.findUnique.mockResolvedValue({ name: 'Acme Clinics' });
  db.importRun.count.mockResolvedValue(0);
  records.importFileKeys.mockResolvedValue(['1-a-team.csv', 'uploads/org1/2-b-big.csv']);
  records.deleteOrganisationRecords.mockResolvedValue({ usersDeleted: 2 });
  storage.listImportFiles.mockResolvedValue([
    { key: 'uploads/org1/2-b-big.csv', lastModified: new Date() },
    { key: 'uploads/org1/3-c-abandoned.csv', lastModified: new Date() },
  ]);
  storage.deleteImportFile.mockResolvedValue(undefined);
});

describe('GET /api/organisation', () => {
  it('says whether the caller may delete the organisation', async () => {
    expect(await (await GET()).json()).toEqual({ name: 'Acme Clinics', canDelete: true });
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role: 'ADMIN' });
    expect(await (await GET()).json()).toEqual({ name: 'Acme Clinics', canDelete: false });
  });
});

describe('DELETE /api/organisation (F3.9)', () => {
  it('deletes the files, then every record, of the caller’s organisation only', async () => {
    const res = await DELETE(del({ confirmName: '  Acme Clinics ' }));
    expect(res.status).toBe(200);
    expect(records.importFileKeys).toHaveBeenCalledWith(db, { organisationId: 'org1' });
    expect(storage.listImportFiles).toHaveBeenCalledWith('uploads/org1/');
    expect(storage.deleteImportFile.mock.calls.map((c) => c[0]).sort()).toEqual([
      '1-a-team.csv',
      'uploads/org1/2-b-big.csv',
      'uploads/org1/3-c-abandoned.csv',
    ]);
    expect(records.deleteOrganisationRecords).toHaveBeenCalledWith(db, 'org1');
    expect(storage.deleteImportFile.mock.invocationCallOrder[0]).toBeLessThan(
      records.deleteOrganisationRecords.mock.invocationCallOrder[0],
    );
  });

  it.each(['ADMIN', 'MEMBER'])('refuses an %s', async (role) => {
    db.user.findUnique.mockResolvedValue({ id: 'u2', organisationId: 'org1', role });
    expect((await DELETE(del({ confirmName: 'Acme Clinics' }))).status).toBe(403);
    expect(records.deleteOrganisationRecords).not.toHaveBeenCalled();
  });

  it('refuses a name that does not match, or a malformed body', async () => {
    expect((await DELETE(del({ confirmName: 'acme clinics' }))).status).toBe(422);
    expect((await DELETE(del({ confirmName: 'Acme Clinics', organisationId: 'org2' }))).status).toBe(422);
    expect((await DELETE(del({}))).status).toBe(422);
    expect(storage.deleteImportFile).not.toHaveBeenCalled();
    expect(records.deleteOrganisationRecords).not.toHaveBeenCalled();
  });

  it('waits for a running import', async () => {
    db.importRun.count.mockResolvedValue(1);
    expect((await DELETE(del({ confirmName: 'Acme Clinics' }))).status).toBe(409);
    expect(records.deleteOrganisationRecords).not.toHaveBeenCalled();
  });

  it('deletes no records when a file cannot be deleted', async () => {
    storage.deleteImportFile.mockRejectedValueOnce(new Error('R2 down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await DELETE(del({ confirmName: 'Acme Clinics' }))).status).toBe(502);
    expect(records.deleteOrganisationRecords).not.toHaveBeenCalled();
  });
});
