import { Queue, type JobsOptions } from 'bullmq';
import IORedis from 'ioredis';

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
    g._redisConn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
      // Heroku Key-Value Store serves TLS (rediss://) with a self-signed
      // certificate, so certificate verification must be turned off there.
      ...(process.env.REDIS_TLS_INSECURE === 'true' && { tls: { rejectUnauthorized: false } }),
    });
  }
  return g._redisConn;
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
