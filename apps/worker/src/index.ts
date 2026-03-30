import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const queueName = 'imports';

export const importQueue = new Queue(queueName, { connection });

const worker = new Worker(
  queueName,
  async (job) => {
    console.log(`[worker] processing job ${job.name}`);

    if (job.name === 'ping') {
      return { ok: true, receivedAt: new Date().toISOString() };
    }

    return { ok: true };
  },
  { connection }
);

worker.on('completed', (job, result) => {
  console.log(`[worker] completed ${job.name}`, result);
});

worker.on('failed', (job, error) => {
  console.error(`[worker] failed ${job?.name}`, error);
});

async function bootstrap() {
  console.log('[worker] started');
  console.log(`[worker] redis: ${redisUrl}`);

  await importQueue.add('ping', { source: 'bootstrap' });
}

bootstrap().catch((error) => {
  console.error('[worker] bootstrap failed', error);
  process.exit(1);
});
