import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { parseImportProcessor } from './jobs/parseImport.js';
import { processImportProcessor } from './jobs/processImport.js';
import { connectorSyncProcessor } from './jobs/connectorSync.js';
import { detectColumnsProcessor } from './jobs/detectColumns.js';
import { anomalyScanProcessor } from './jobs/anomalyScan.js';
import { createDeadLetterQueue, handleJobFailure } from './lib/deadLetter.js';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const QUEUE = 'imports';

export const importQueue = new Queue(QUEUE, { connection });
const deadLetterQueue = createDeadLetterQueue(connection);

const worker = new Worker(
  QUEUE,
  async (job) => {
    switch (job.name) {
      case 'parse-import':
        return parseImportProcessor(job);
      case 'process-import':
        return processImportProcessor(job);
      case 'connector-sync':
        return connectorSyncProcessor(job);
      case 'detect-columns':
        return detectColumnsProcessor(job);
      case 'anomaly-scan':
        return anomalyScanProcessor(job);
      case 'ping':
        return { ok: true, receivedAt: new Date().toISOString() };
      default:
        throw new Error(`Unknown job name: ${job.name}`);
    }
  },
  { connection },
);

worker.on('completed', (job) => {
  console.log(`[worker] ✓ ${job.name} (${job.id})`);
});

worker.on('failed', (job, err) => {
  console.error(`[worker] ✗ ${job?.name} (${job?.id})`, err.message);
  handleJobFailure(deadLetterQueue, job, err).catch((dlqErr) => {
    console.error(`[worker] dead-letter handling failed for ${job?.name} (${job?.id})`, dlqErr);
  });
});

async function bootstrap() {
  console.log('[worker] started');
  console.log(`[worker] redis: ${redisUrl}`);
  await importQueue.add('ping', { source: 'bootstrap' });

  // Weekly "Insights this week" anomaly scan — every Monday at 06:00.
  await importQueue.add(
    'anomaly-scan',
    {},
    { repeat: { pattern: '0 6 * * 1' }, jobId: 'weekly-anomaly-scan' },
  );
}

bootstrap().catch((err) => {
  console.error('[worker] bootstrap failed', err);
  process.exit(1);
});
