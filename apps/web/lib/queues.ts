import { Queue } from 'bullmq';
import IORedis from 'ioredis';

// Singleton Redis connection + Queue — survives Next.js dev hot-reloads
const g = globalThis as unknown as {
  _redisConn?: IORedis;
  _importQueue?: Queue;
};

function getRedis(): IORedis {
  if (!g._redisConn) {
    g._redisConn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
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
