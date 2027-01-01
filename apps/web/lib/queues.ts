import { Queue, type Job, type JobsOptions } from 'bullmq';
import IORedis from 'ioredis';
import { NextResponse } from 'next/server';

// Default retry policy for import/sync jobs: 3 attempts with exponential
// backoff (5s, 10s, 20s). After the final attempt fails, the worker records
// the job in the `imports-dlq` dead-letter queue and marks the associated
// ImportRun/DataSource as failed — see apps/worker/src/lib/deadLetter.ts.
export const IMPORT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
};

// Singleton Redis connection + Queue — survives Next.js dev hot-reloads
const g = globalThis as unknown as {
  _redisConn?: IORedis;
  _importQueue?: Queue;
};

function getRedis(): IORedis {
  if (!g._redisConn) {
    const conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      // The web app only adds jobs, so a call fails rather than wait for ever
      // on a wrong address or password (K1). The worker keeps retrying.
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      // Heroku Key-Value Store serves TLS (rediss://) with a self-signed
      // certificate, so certificate verification must be turned off there.
      ...(process.env.REDIS_TLS_INSECURE === 'true' && { tls: { rejectUnauthorized: false } }),
    });
    conn.on('error', (err) => console.error('[queues] redis:', err.message));
    g._redisConn = conn;
  }
  return g._redisConn;
}

/** How long a request waits for Redis before it gives up (K1). */
export const QUEUE_TIMEOUT_MS = 8000;

export const QUEUE_DOWN_MESSAGE = 'Koora could not reach its import service, so nothing was started. Try again in a minute.';

export class QueueUnavailableError extends Error {
  constructor() {
    super(QUEUE_DOWN_MESSAGE);
    this.name = 'QueueUnavailableError';
  }
}

/** Drops the connection, so the next request connects afresh with the current settings. */
function resetQueue(): void {
  const { _redisConn: conn, _importQueue: queue } = g;
  g._redisConn = undefined;
  g._importQueue = undefined;
  queue?.close().catch(() => undefined);
  conn?.disconnect();
}

async function bounded<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new QueueUnavailableError()), QUEUE_TIMEOUT_MS);
  });
  work.catch(() => undefined); // a late failure after the timeout is already handled
  try {
    return await Promise.race([work, timeout]);
  } catch (err) {
    console.error(`[queues] ${what} failed:`, err instanceof Error ? err.message : err);
    resetQueue();
    throw err instanceof QueueUnavailableError ? err : new QueueUnavailableError();
  } finally {
    clearTimeout(timer);
  }
}

/** Whether Redis answers in time. Check it before saving anything a job will need (K1). */
export async function importQueueReady(): Promise<boolean> {
  try {
    await bounded(getRedis().ping(), 'ping');
    return true;
  } catch {
    return false;
  }
}

/** Adds a job to the import queue, or throws QueueUnavailableError within QUEUE_TIMEOUT_MS. */
export function addImportJob(name: string, data: Record<string, unknown>, opts: JobsOptions = IMPORT_JOB_OPTIONS): Promise<Job> {
  return bounded(getImportQueue().add(name, data, opts), `queueing ${name}`);
}

/**
 * Reads a source for the first time, as soon as it is connected. It is saved by
 * then, so when this cannot be queued "Sync now" starts it instead.
 */
export async function startFirstSync(dataSourceId: string): Promise<void> {
  try {
    await addImportJob('connector-sync', { dataSourceId });
  } catch (err) {
    console.error('[queues] could not start the first sync:', err instanceof Error ? err.message : err);
  }
}

export function queueDownResponse(): NextResponse {
  return NextResponse.json({ error: QUEUE_DOWN_MESSAGE }, { status: 503 });
}

/** For `.catch()` on addImportJob in a route: a plain 503 when Redis is down, any other error rethrown. */
export function queueFailure(err: unknown): NextResponse {
  if (err instanceof QueueUnavailableError) return queueDownResponse();
  throw err;
}

export function getImportQueue(): Queue {
  if (!g._importQueue) {
    g._importQueue = new Queue('imports', { connection: getRedis() });
  }
  return g._importQueue;
}

export interface QueueCounts {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
}

/**
 * Job counts for the import queue and its dead-letter queue (O5 system
 * health). Null when Redis doesn't answer within two seconds.
 */
export async function queueCounts(): Promise<QueueCounts[] | null> {
  const names = ['imports', 'imports-dlq'];
  const read = Promise.all(
    names.map(async (name) => {
      const queue = name === 'imports' ? getImportQueue() : new Queue(name, { connection: getRedis() });
      try {
        const c = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
        return { name, waiting: c.waiting ?? 0, active: c.active ?? 0, delayed: c.delayed ?? 0, failed: c.failed ?? 0 };
      } finally {
        if (name !== 'imports') await queue.close();
      }
    }),
  );
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000));
  return Promise.race([read, timeout]).catch(() => null);
}
