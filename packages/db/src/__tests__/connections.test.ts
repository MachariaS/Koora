import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { careForConnections, connectionUrl, isTooManyConnections, retryWhenFull } from '../connections';
import { hasTestDatabase } from '../testing';

describe('connectionUrl', () => {
  const limit = (url: string, onVercel: boolean) => new URL(connectionUrl(url, onVercel)!).searchParams.get('connection_limit');

  it('caps the web app and the worker', () => {
    expect(limit('postgresql://u:p@h:5432/d?sslmode=require&connection_limit=3', true)).toBe('2');
    expect(limit('postgresql://u:p@h:5432/d', false)).toBe('5');
  });

  it('keeps a lower limit and the other settings', () => {
    const url = new URL(connectionUrl('postgresql://u:p%40x@h:5432/d?sslmode=require&connection_limit=1', true)!);
    expect(url.searchParams.get('connection_limit')).toBe('1');
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(url.password).toBe('p%40x');
  });

  it('passes through a missing or unreadable URL', () => {
    expect(connectionUrl(undefined, true)).toBeUndefined();
    expect(connectionUrl('not a url', true)).toBe('not a url');
  });
});

describe('retryWhenFull', () => {
  const full = Object.assign(new Error('full'), { code: 'P2037' });

  it('retries only when the database is full, and gives up in the end', async () => {
    const run = vi.fn().mockRejectedValueOnce(full).mockResolvedValue('ok');
    await expect(retryWhenFull(run, undefined, [1])).resolves.toBe('ok');

    const other = vi.fn().mockRejectedValue(new Error('broken'));
    await expect(retryWhenFull(other, undefined, [1, 1])).rejects.toThrow('broken');
    expect(other).toHaveBeenCalledTimes(1);

    const always = vi.fn().mockRejectedValue(full);
    await expect(retryWhenFull(always, undefined, [1, 1])).rejects.toBe(full);
    expect(always).toHaveBeenCalledTimes(3);
  });
});

describe.skipIf(!hasTestDatabase)('careForConnections', () => {
  const admin = new PrismaClient();
  const role = `conn_${randomUUID().replaceAll('-', '')}`;
  const open: PrismaClient[] = [];
  const connect = () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.username = role;
    url.password = 'test';
    url.searchParams.set('connection_limit', '1');
    const client = new PrismaClient({ datasourceUrl: url.toString(), log: [] });
    open.push(client);
    return client;
  };
  const connections = async () => {
    const [row] = await admin.$queryRaw<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where usename = ${role}`;
    return row!.n;
  };

  beforeAll(async () => {
    // A role allowed a single connection stands in for a full database.
    await admin.$executeRawUnsafe(`create role ${role} login password 'test' connection limit 1`);
  });
  afterAll(async () => {
    await Promise.all(open.map((c) => c.$disconnect()));
    await admin.$executeRawUnsafe(`drop role ${role}`);
    await admin.$disconnect();
  });

  it('waits for a connection that an idle client gives back', async () => {
    const plain = connect();
    await plain.$queryRaw`select 1`;
    const err = await connect().$queryRaw`select 1`.catch((e: unknown) => e);
    expect(isTooManyConnections(err)).toBe(true);
    await plain.$disconnect();

    const waits: Promise<unknown>[] = [];
    const first = careForConnections(connect(), { idleMs: 300, waitUntil: (p) => waits.push(p) });
    const second = careForConnections(connect(), { idleMs: 300 });
    await first.$queryRaw`select 1`;
    expect(await connections()).toBe(1);
    await expect(second.$queryRaw`select 2 as n`).resolves.toEqual([{ n: 2 }]);
    await Promise.all(waits);
    // The first client comes back by itself, through a transaction this time.
    await expect(first.$transaction(async (tx) => tx.$queryRaw`select 3 as n`)).resolves.toEqual([{ n: 3 }]);
    await vi.waitFor(async () => expect(await connections()).toBe(0), { timeout: 3000 });
  });

  it('keeps the connection through a transaction with a pause in it', async () => {
    const client = careForConnections(connect(), { idleMs: 50 });
    const result = await client.$transaction(async (tx) => {
      await tx.$queryRaw`select 1`;
      await new Promise((resolve) => setTimeout(resolve, 250));
      return tx.$queryRaw`select 4 as n`;
    });
    expect(result).toEqual([{ n: 4 }]);
    const batch = await client.$transaction([client.$queryRaw`select 5 as n`, client.$queryRaw`select 6 as n`]);
    expect(batch).toEqual([[{ n: 5 }], [{ n: 6 }]]);
  });
});
