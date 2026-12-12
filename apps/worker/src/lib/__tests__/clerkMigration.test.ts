import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { moveUsersToClerkProduction } from '../clerkMigration';

const KEY = 'sk_live_test';

/** A fake Clerk production instance: users by email, plus every request made. */
function fakeClerk(existing: Record<string, string> = {}) {
  const users = new Map(Object.entries(existing));
  const created: { email: string; first_name?: string; last_name?: string }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${KEY}`);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { email_address: string[]; first_name?: string; last_name?: string };
      const email = body.email_address[0]!;
      const id = `user_prod_${users.size + 1}`;
      users.set(email, id);
      created.push({ email, first_name: body.first_name, last_name: body.last_name });
      return new Response(JSON.stringify({ id }), { status: 200 });
    }
    const email = url.searchParams.get('email_address')!;
    const id = users.get(email);
    return new Response(JSON.stringify(id ? [{ id }] : []), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { users, created, fetchMock };
}

describe('moveUsersToClerkProduction', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('refuses a development key', async () => {
    await expect(
      moveUsersToClerkProduction(prisma, 'sk_test_abc', { dryRun: true, onlyUserIds: [] }),
    ).rejects.toThrow(/production secret key/);
  });
});

describe.skipIf(!hasTestDatabase)('moveUsersToClerkProduction against the database', () => {
  const orgIds: string[] = [];
  let userIds: string[] = [];
  let tag = '';

  beforeEach(() => {
    tag = randomUUID().slice(0, 8);
    userIds = [];
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  });
  afterAll(async () => {
    for (const id of orgIds) await deleteTestOrg(prisma, id);
  });

  async function devUser(local: string, name: string | null) {
    const org = await createTestOrg(prisma, 'Clerk move');
    orgIds.push(org.id);
    const user = await prisma.user.create({
      data: { clerkId: `user_dev_${local}_${tag}`, email: `${local}-${tag}@example.com`, name, organisationId: org.id },
    });
    userIds.push(user.id);
    return user;
  }
  const clerkIdOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id } })).clerkId;

  it('creates missing users in Clerk and relinks them, keeping their organisation', async () => {
    const ada = await devUser('ada', 'Ada Lovelace Byron');
    const clerk = fakeClerk();

    const result = await moveUsersToClerkProduction(prisma, KEY, { dryRun: false, onlyUserIds: userIds });

    expect(result).toMatchObject({ moved: 1, createdInClerk: 1, alreadyMoved: 0, skipped: [] });
    expect(clerk.created).toEqual([{ email: ada.email, first_name: 'Ada', last_name: 'Lovelace Byron' }]);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: ada.id } });
    expect(after.clerkId).toBe(clerk.users.get(ada.email));
    expect(after.organisationId).toBe(ada.organisationId);
  });

  it('links to an existing production user instead of creating one, and is safe to rerun', async () => {
    const grace = await devUser('grace', null);
    const clerk = fakeClerk({ [grace.email]: 'user_prod_existing' });

    await moveUsersToClerkProduction(prisma, KEY, { dryRun: false, onlyUserIds: userIds });
    expect(await clerkIdOf(grace.id)).toBe('user_prod_existing');
    expect(clerk.created).toEqual([]);

    const again = await moveUsersToClerkProduction(prisma, KEY, { dryRun: false, onlyUserIds: userIds });
    expect(again).toMatchObject({ moved: 0, alreadyMoved: 1 });
  });

  it('changes nothing on a dry run', async () => {
    const alan = await devUser('alan', 'Alan Turing');
    const clerk = fakeClerk();

    const result = await moveUsersToClerkProduction(prisma, KEY, { dryRun: true, onlyUserIds: userIds });

    expect(result).toMatchObject({ moved: 1, createdInClerk: 1 });
    expect(clerk.fetchMock.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
    expect(await clerkIdOf(alan.id)).toBe(alan.clerkId);
  });

  it('skips a user whose production account already has its own Koora row', async () => {
    const old = await devUser('linus', 'Linus');
    const early = await prisma.user.create({
      data: { clerkId: `user_prod_early_${tag}`, email: `linus-new-${tag}@example.com` },
    });
    userIds.push(early.id);
    fakeClerk({ [old.email]: early.clerkId });

    const result = await moveUsersToClerkProduction(prisma, KEY, { dryRun: false, onlyUserIds: userIds });

    expect(result.skipped).toEqual([{ userId: old.id, reason: expect.stringContaining(early.id) }]);
    expect(await clerkIdOf(old.id)).toBe(old.clerkId);
  });
});
