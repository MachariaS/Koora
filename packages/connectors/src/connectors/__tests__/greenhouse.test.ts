import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { greenhouseConnector } from '../greenhouse';
import { createSource, jsonResponse, stubFetch } from './helpers';

const job = (id: number, status: 'open' | 'closed' | 'draft', extra: Record<string, unknown> = {}) => ({
  id,
  name: `Job ${id}`,
  departments: [{ id: 1, name: 'Engineering' }],
  status,
  opened_at: '2026-09-01T00:00:00Z',
  closed_at: null,
  updated_at: '2026-10-01T00:00:00Z',
  ...extra,
});

const application = (id: number, status: 'active' | 'hired' | 'rejected' | 'withdrawn', extra: Record<string, unknown> = {}) => ({
  id,
  candidate_id: id * 10,
  jobs: [{ id: 101 }],
  status,
  applied_at: '2026-09-05T00:00:00Z',
  last_activity_at: '2026-10-10T00:00:00Z',
  current_stage: { name: 'Onsite' },
  source: { public_name: 'LinkedIn' },
  candidate: {
    first_name: 'Cand',
    last_name: `Number${id}`,
    email_addresses: [
      { value: `personal${id}@example.com`, type: 'personal' },
      { value: `work${id}@example.com`, type: 'work' },
    ],
  },
  ...extra,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('greenhouse connection checks', () => {
  it('accepts a key the Harvest API accepts, sending it as Basic auth', async () => {
    const fetchMock = stubFetch([[/\/jobs\?per_page=1/, () => jsonResponse([])]]);
    expect(await greenhouseConnector.connect({ apiKey: 'gh_key' })).toEqual({ success: true, credentials: { apiKey: 'gh_key' } });
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('gh_key:').toString('base64')}`);
  });

  it('rejects a key the API refuses, and treats network errors as a failed check', async () => {
    stubFetch([[/jobs/, () => jsonResponse({ message: 'Unauthorized' }, { status: 401 })]]);
    expect(await greenhouseConnector.connect({ apiKey: 'bad' })).toMatchObject({ success: false });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await greenhouseConnector.testConnection({ apiKey: 'x' })).toBe(false);
  });

  it('has nothing to revoke on disconnect', async () => {
    await expect(greenhouseConnector.disconnect({} as never)).resolves.toBeUndefined();
  });
});

describe.skipIf(!hasTestDatabase)('greenhouse sync', () => {
  const orgIds: string[] = [];
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function source() {
    const ds = await createSource('GREENHOUSE', { apiKey: 'gh_test' });
    orgIds.push(ds.organisationId);
    return ds;
  }

  const offer = (id: number, applicationId: number, status: 'unresolved' | 'accepted' | 'rejected' | 'deprecated', extra: Record<string, unknown> = {}) => ({
    id,
    application_id: applicationId,
    status,
    created_at: '2026-10-01T09:00:00Z',
    sent_at: '2026-10-02',
    resolved_at: status === 'unresolved' ? null : '2026-10-05T00:00:00Z',
    ...extra,
  });

  it('upserts every job across pages, the applications of open and closed jobs, and offers', async () => {
    const ds = await source();
    stubFetch([
      [/\/jobs\?per_page=500$/, () => jsonResponse([job(101, 'open')], { link: '<https://harvest.greenhouse.io/v1/jobs?page=2>; rel="next"' })],
      [/\/jobs\?page=2/, () => jsonResponse([
        job(102, 'closed', { closed_at: '2026-10-15T00:00:00Z', departments: [{ id: 2, name: 'Sales' }] }),
        job(103, 'draft', { departments: [], opened_at: null }),
        job(104, 'closed', { closed_at: '2026-10-20T00:00:00Z' }),
      ])],
      [/applications\?per_page=500/, () => jsonResponse([
        application(1, 'active'),
        application(2, 'rejected'),
        application(3, 'active', { current_stage: null, source: null, applied_at: null, candidate: { first_name: 'Solo', last_name: '', email_addresses: [] } }),
        application(4, 'hired', { jobs: [{ id: 102 }] }),
        application(5, 'active', { jobs: [], prospect: true }),
      ])],
      [/offers\?per_page=500/, () => jsonResponse([
        offer(71, 4, 'accepted'),
        offer(72, 1, 'deprecated'),
        offer(73, 1, 'unresolved', { sent_at: null }),
        offer(74, 5, 'accepted'),
      ])],
    ]);

    const result = await greenhouseConnector.sync(ds, prisma);
    expect(result).toEqual({ rowsSynced: 10, rowsFailed: 0, errors: [] });

    const roles = await prisma.pipelineRole.findMany({ where: { dataSourceId: ds.id }, orderBy: { externalId: 'asc' } });
    // A closed job that hired someone was filled; one that did not was closed.
    expect(roles.map((r) => [r.externalId, r.status, r.department])).toEqual([
      ['101', 'OPEN', 'Engineering'],
      ['102', 'FILLED', 'Sales'],
      ['103', 'ON_HOLD', null],
      ['104', 'CLOSED', 'Engineering'],
    ]);
    expect(roles[1]!.filledAt?.toISOString()).toBe('2026-10-15T00:00:00.000Z');
    expect(roles[0]!.filledAt).toBeNull();
    expect(roles[3]!.filledAt).toBeNull();
    expect(roles[2]!.openedAt).toBeNull();

    const apps = await prisma.application.findMany({ where: { dataSourceId: ds.id }, orderBy: { externalId: 'asc' } });
    expect(apps.map((a) => [a.externalId, a.status, a.stage])).toEqual([
      ['1', 'ACTIVE', 'Onsite'],
      ['2', 'REJECTED', 'Onsite'],
      ['3', 'ACTIVE', 'Applied'],
      ['4', 'HIRED', 'Onsite'],
    ]);
    // Work email wins over personal; the hire and rejection dates come from last activity.
    expect(apps[0]).toMatchObject({ candidateName: 'Cand Number1', candidateEmail: 'work1@example.com', candidateExternalId: '10', source: 'LinkedIn' });
    expect(apps[3]!.pipelineRoleId).toBe(roles[1]!.id);
    expect(apps[3]!.hiredAt?.toISOString()).toBe('2026-10-10T00:00:00.000Z');
    expect(apps[1]!.rejectedAt?.toISOString()).toBe('2026-10-10T00:00:00.000Z');
    expect(apps[2]).toMatchObject({ candidateName: 'Solo', candidateEmail: null, source: null, appliedAt: null });

    // A replaced version of an offer is not counted; one with no send date counts from when it was made.
    const offers = await prisma.offer.findMany({ where: { dataSourceId: ds.id }, orderBy: { externalId: 'asc' } });
    expect(offers.map((o) => [o.externalId, o.status, o.applicationId])).toEqual([
      ['71', 'ACCEPTED', apps[3]!.id],
      ['73', 'PENDING', apps[0]!.id],
    ]);
    expect(offers[0]!.extendedAt?.toISOString()).toBe('2026-10-02T00:00:00.000Z');
    expect(offers[0]!.respondedAt?.toISOString()).toBe('2026-10-05T00:00:00.000Z');
    expect(offers[1]!.extendedAt?.toISOString()).toBe('2026-10-01T09:00:00.000Z');
  });

  it('updates existing rows on a re-sync instead of duplicating them', async () => {
    const ds = await source();
    const routes = (appStatus: 'active' | 'withdrawn', title: string, offerId: number) => stubFetch([
      [/\/jobs\?per_page=500/, () => jsonResponse([job(201, 'open', { name: title })])],
      [/applications\?per_page=500/, () => jsonResponse([application(9, appStatus, { jobs: [{ id: 201 }] })])],
      [/offers\?per_page=500/, () => jsonResponse([offer(offerId, 9, 'unresolved')])],
    ]);

    routes('active', 'Original title', 91);
    await greenhouseConnector.sync(ds, prisma);
    // A new version of the offer replaces the old one.
    routes('withdrawn', 'Renamed title', 92);
    expect(await greenhouseConnector.sync(ds, prisma)).toMatchObject({ rowsSynced: 3, rowsFailed: 0 });

    const roles = await prisma.pipelineRole.findMany({ where: { dataSourceId: ds.id } });
    expect(roles).toHaveLength(1);
    expect(roles[0]!.title).toBe('Renamed title');
    const apps = await prisma.application.findMany({ where: { pipelineRoleId: roles[0]!.id } });
    expect(apps).toHaveLength(1);
    expect(apps[0]!.status).toBe('WITHDRAWN');
    const offers = await prisma.offer.findMany({ where: { applicationId: apps[0]!.id } });
    expect(offers.map((o) => o.externalId)).toEqual(['92']);
  });

  it('records a failed application fetch, carries on, and keeps what a past sync found', async () => {
    const ds = await source();
    const closed = job(301, 'closed', { closed_at: '2026-10-15T00:00:00Z' });
    stubFetch([
      [/\/jobs\?per_page=500/, () => jsonResponse([closed])],
      [/applications\?per_page=500/, () => jsonResponse([application(31, 'hired', { jobs: [{ id: 301 }] })])],
      [/offers/, () => jsonResponse([])],
    ]);
    await greenhouseConnector.sync(ds, prisma);

    stubFetch([
      [/\/jobs\?per_page=500/, () => jsonResponse([{ ...closed, name: 'Renamed' }])],
      [/applications\?per_page=500/, () => new Response('rate limited', { status: 429 })],
      [/offers/, () => jsonResponse([])],
    ]);
    const result = await greenhouseConnector.sync(ds, prisma);
    expect(result.rowsSynced).toBe(1);
    expect(result.errors).toEqual(['Fetching applications: Greenhouse API error 429: rate limited']);
    const role = await prisma.pipelineRole.findFirstOrThrow({ where: { dataSourceId: ds.id } });
    expect(role).toMatchObject({ title: 'Renamed', status: 'FILLED' });
    expect(role.filledAt?.toISOString()).toBe('2026-10-15T00:00:00.000Z');
  });

  it('throws when the job list cannot be fetched', async () => {
    const ds = await source();
    stubFetch([[/jobs/, () => new Response('nope', { status: 500 })]]);
    await expect(greenhouseConnector.sync(ds, prisma)).rejects.toThrow('Greenhouse API error 500: nope');
  });
});
