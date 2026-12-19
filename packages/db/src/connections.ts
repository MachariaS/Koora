import type { PrismaClient } from '@prisma/client';

// The database accepts 20 connections in total, shared by every web server
// instance and the worker. Vercel runs many small instances and pauses idle
// ones with their connections still open, so each instance keeps few
// connections, hands them back when it goes quiet, and waits its turn when
// the database is full.

const WEB_CONNECTIONS = 2;
const WORKER_CONNECTIONS = 5;

/** The database URL with a connection limit suited to where this runs. */
export function connectionUrl(url: string | undefined, onVercel: boolean): string | undefined {
  if (!url) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const current = Number(parsed.searchParams.get('connection_limit')) || Infinity;
  parsed.searchParams.set('connection_limit', String(Math.min(current, onVercel ? WEB_CONNECTIONS : WORKER_CONNECTIONS)));
  // Queries queue for a connection, so allow them a little longer than the default 10 seconds.
  if (!parsed.searchParams.has('pool_timeout')) parsed.searchParams.set('pool_timeout', '20');
  return parsed.toString();
}

/** The database refused a new connection, so the query never ran and is safe to repeat. */
export function isTooManyConnections(err: unknown): boolean {
  const e = err as { code?: unknown; errorCode?: unknown; message?: unknown } | null;
  return (
    e?.code === 'P2037' ||
    e?.errorCode === 'P2037' ||
    (typeof e?.message === 'string' && /too many (database )?(connections|clients)|remaining connection slots/i.test(e.message))
  );
}

// Together well over the web servers' idle time, so connections they release are seen here.
const RETRY_DELAYS_MS = [100, 250, 500, 1000, 2000, 4000];

/** Repeats `run` with growing, slightly random waits while the database is full. */
export async function retryWhenFull<T>(
  run: () => Promise<T>,
  canRetry: () => boolean = () => true,
  delays: number[] = RETRY_DELAYS_MS,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      const delay = delays[attempt];
      if (delay === undefined || !isTooManyConnections(err) || !canRetry()) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay * (0.75 + Math.random() / 2)));
    }
  }
}

export interface ConnectionCareOptions {
  /** Disconnect after this long without a query. Leave out to stay connected. */
  idleMs?: number;
  /** Keeps a serverless instance awake until the promise settles. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Makes a client wait and retry when the database is full and, with `idleMs`,
 * close its connections once quiet. Prisma reconnects by itself on the next query.
 */
export function careForConnections(client: PrismaClient, { idleMs, waitUntil }: ConnectionCareOptions = {}): PrismaClient {
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle: (() => void) | undefined;

  const begin = () => {
    active++;
    clearTimeout(timer);
    settle?.();
    settle = undefined;
  };
  const end = () => {
    active--;
    if (active > 0 || idleMs === undefined) return;
    const released = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const done = settle;
    timer = setTimeout(() => {
      client
        .$disconnect()
        .catch((err) => console.warn('[db] could not close idle connections', err))
        .finally(done);
    }, idleMs);
    waitUntil?.(released);
  };
  const tracked = async <T>(run: () => Promise<T>): Promise<T> => {
    begin();
    try {
      return await run();
    } finally {
      end();
    }
  };

  client.$use((params, next) =>
    // A query inside a transaction already has its connection; repeating it could run it twice.
    tracked(() => (params.runInTransaction ? next(params) : retryWhenFull(() => next(params)))),
  );

  // Transactions are counted as a whole, so connections never close between their steps.
  const transaction = client.$transaction.bind(client) as (arg: unknown, options?: unknown) => Promise<unknown>;
  const wrapped = (arg: unknown, options?: unknown) =>
    tracked(() => {
      if (typeof arg !== 'function') return transaction(arg, options);
      let started = false;
      const steps = (tx: unknown) => {
        started = true;
        return (arg as (tx: unknown) => Promise<unknown>)(tx);
      };
      return retryWhenFull(
        () => transaction(steps, options),
        () => !started,
      );
    });
  client.$transaction = wrapped as PrismaClient['$transaction'];

  return client;
}
