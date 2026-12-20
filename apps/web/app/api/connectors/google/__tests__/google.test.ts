import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ user: { findUnique: vi.fn() }, dataSource: { create: vi.fn() } }));
const caller = vi.hoisted(() => ({ id: 'clerk_1' }));
const getToken = vi.hoisted(() => vi.fn());

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: caller.id }) }));
vi.mock('@koora/db', async () => ({
  ...(await vi.importActual<typeof import('@koora/db/src/dimensions')>('@koora/db/src/dimensions')),
  prisma: db,
  recordAudit: vi.fn(),
  recordActivation: vi.fn(),
}));
vi.mock('@koora/connectors', () => ({
  encryptCredentials: (c: object) => c,
  makeOAuth2Client: () => ({ generateAuthUrl: ({ state }: { state: string }) => `https://google.test/?state=${state}`, getToken }),
}));

import { readSpreadsheetLinks } from '@/lib/spreadsheetLinks';
import { GET as AUTH } from '../auth/route';
import { GET as CALLBACK } from '../callback/route';

const A = 'a'.repeat(44);
const B = 'b'.repeat(44);
const start = (links: string) => AUTH(new NextRequest(`http://localhost/api/connectors/google/auth?spreadsheetId=${encodeURIComponent(links)}`));

beforeEach(() => {
  vi.clearAllMocks();
  caller.id = 'clerk_1';
  db.user.findUnique.mockResolvedValue({ id: 'u1', organisationId: 'org1', role: 'OWNER' });
  let n = 0;
  db.dataSource.create.mockImplementation(async () => ({ id: `ds${++n}`, name: 'x' }));
  getToken.mockResolvedValue({ tokens: { access_token: 'a', refresh_token: 'r' } });
});

describe('connecting several spreadsheets', () => {
  it('reads links and IDs, once each', () => {
    expect(readSpreadsheetLinks(`https://docs.google.com/spreadsheets/d/${A}/edit#gid=0\n ${B}, ${A}`)).toEqual({ ids: [A, B] });
    expect(readSpreadsheetLinks(' \n')).toHaveProperty('error');
    expect(readSpreadsheetLinks(`${A}\nhttps://example.com`)).toHaveProperty('error');
    expect(readSpreadsheetLinks(Array.from({ length: 11 }, (_, i) => String(i).padStart(30, 'x')).join('\n'))).toHaveProperty('error');
  });

  it('connects each with one sign-in, then asks for tabs', async () => {
    const state = new URL((await start(`${A}\n${B}`)).headers.get('location')!).searchParams.get('state')!;
    const res = await CALLBACK(new NextRequest(`http://localhost/api/connectors/google/callback?code=c&state=${state}`));
    expect(db.dataSource.create.mock.calls.map((c) => [c[0].data.organisationId, c[0].data.credentials.spreadsheetId])).toEqual([['org1', A], ['org1', B]]);
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(new URL(res.headers.get('location')!).searchParams.get('choose')).toBe('ds1,ds2');
  });

  it('refuses a sign-in started by someone else', async () => {
    const state = new URL((await start(A)).headers.get('location')!).searchParams.get('state')!;
    caller.id = 'clerk_2';
    const res = await CALLBACK(new NextRequest(`http://localhost/api/connectors/google/callback?code=c&state=${state}`));
    expect(res.headers.get('location')).toContain('invalid_state');
    expect(db.dataSource.create).not.toHaveBeenCalled();
  });
});
