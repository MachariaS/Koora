import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { parseImportProcessor } from './jobs/parseImport.js';
import { parseWorkbookProcessor } from './jobs/parseWorkbook.js';
import { importWorkbookProcessor } from './jobs/importWorkbook.js';
import { processImportProcessor } from './jobs/processImport.js';
import { connectorSyncProcessor } from './jobs/connectorSync.js';
import { detectColumnsProcessor } from './jobs/detectColumns.js';
import { weeklyDigestProcessor } from './jobs/weeklyDigest.js';
import { agentTasksProcessor } from './jobs/agentTasks.js';
import { scheduledSyncsProcessor } from './jobs/scheduledSyncs.js';
import { fileRetentionProcessor } from './jobs/fileRetention.js';
import { auditRetentionProcessor } from './jobs/auditRetention.js';
import { reportSchedulesProcessor } from './jobs/reportSchedules.js';
import { reportSendProcessor } from './jobs/reportSend.js';
import { hiringSnapshotsProcessor } from './jobs/hiringSnapshots.js';
import { nightlyWatchProcessor } from './jobs/nightlyWatch.js';
import { createDeadLetterQueue, handleJobFailure } from './lib/deadLetter.js';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
  // Heroku Key-Value Store serves TLS (rediss://) with a self-signed
  // certificate, so certificate verification must be turned off there.
  ...(process.env.REDIS_TLS_INSECURE === 'true' && { tls: { rejectUnauthorized: false } }),
});
const QUEUE = 'imports';

export const importQueue = new Queue(QUEUE, { connection });
const deadLetterQueue = createDeadLetterQueue(connection);

const worker = new Worker(
  QUEUE,
  async (job) => {
    switch (job.name) {
      case 'parse-import':
        return parseImportProcessor(job);
      case 'parse-workbook':
        return parseWorkbookProcessor(job);
      case 'import-workbook':
        return importWorkbookProcessor(job);
      case 'process-import':
        return processImportProcessor(job);
      case 'connector-sync':
        return connectorSyncProcessor(job);
      case 'detect-columns':
        return detectColumnsProcessor(job);
      case 'anomaly-scan':
        // Replaced by the weekly digest (F2.6); an old repeat may fire once more.
        return { skipped: 'replaced by weekly-digest' };
      case 'weekly-digest':
        return weeklyDigestProcessor(job);
      case 'agent-tasks':
        return agentTasksProcessor(job);
      case 'scheduled-syncs':
        return scheduledSyncsProcessor(job, importQueue);
      case 'hiring-snapshots':
        return hiringSnapshotsProcessor(job);
      case 'nightly-watch':
        return nightlyWatchProcessor(job);
      case 'report-schedules':
        return reportSchedulesProcessor(job, importQueue);
      case 'report-send':
        return reportSendProcessor(job);
      case 'file-retention':
        return fileRetentionProcessor(job);
      case 'audit-retention':
        return auditRetentionProcessor(job);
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
  console.log(`[worker] redis: ${redisUrl.replace(/\/\/[^@]*@/, '//***@')}`);
  await importQueue.add('ping', { source: 'bootstrap' });

  // The log-only anomaly scan was replaced by the weekly digest (F2.6).
  try {
    await importQueue.removeRepeatable('anomaly-scan', { pattern: '0 6 * * 1' }, 'weekly-anomaly-scan');
  } catch (err) {
    console.warn('[worker] could not remove the old anomaly-scan repeat', err);
  }

  // Weekly digests (F2.6): each organisation picks its day and hour, so check
  // every hour, a few minutes past, after the hourly syncs have been queued.
  await importQueue.add('weekly-digest', {}, { repeat: { pattern: '10 * * * *' }, jobId: 'hourly-weekly-digest' });

  // Scheduled agent tasks (F2.3) — a few minutes past every hour.
  await importQueue.add('agent-tasks', {}, { repeat: { pattern: '5 * * * *' }, jobId: 'hourly-agent-tasks' });

  // Scheduled connector syncs (F2.7) — every hour on the hour.
  await importQueue.add('scheduled-syncs', {}, { repeat: { pattern: '0 * * * *' }, jobId: 'hourly-scheduled-syncs' });

  // Hiring counts (F7) — between the syncs and the reports that compare them.
  await importQueue.add('hiring-snapshots', {}, { repeat: { pattern: '12 * * * *' }, jobId: 'hourly-hiring-snapshots' });

  // Scheduled reports (D4) — after the hourly syncs have had time to run.
  await importQueue.add('report-schedules', {}, { repeat: { pattern: '15 * * * *' }, jobId: 'hourly-report-schedules' });

  // Alerts (A1) — every organisation at five in the morning on its own clock, so check every hour.
  await importQueue.add('nightly-watch', {}, { repeat: { pattern: '20 * * * *' }, jobId: 'hourly-nightly-watch' });

  // File retention (F3.9) — once a day, in the quiet hours.
  await importQueue.add('file-retention', {}, { repeat: { pattern: '20 3 * * *' }, jobId: 'daily-file-retention' });

  // Audit log retention (F4.5) — entries are kept 12 months.
  await importQueue.add('audit-retention', {}, { repeat: { pattern: '40 3 * * *' }, jobId: 'daily-audit-retention' });
}

// Heroku (and ECS) send SIGTERM on deploys and restarts — let in-flight jobs
// finish instead of dropping them mid-import.
async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, closing`);
  await worker.close();
  await connection.quit();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

bootstrap().catch((err) => {
  console.error('[worker] bootstrap failed', err);
  process.exit(1);
});
