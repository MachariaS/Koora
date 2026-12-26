import { createServer, type Server, type Socket } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// A real Redis client against addresses that do not work (K1): every call ends
// within QUEUE_TIMEOUT_MS instead of waiting for ever.
let silent: Server;
let silentPort = 0;
const sockets = new Set<Socket>();

beforeAll(async () => {
  // Accepts connections and never answers, like a Redis that has stopped responding.
  silent = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
  silentPort = (silent.address() as { port: number }).port;
});
afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => silent.close(() => resolve()));
});

async function load(url: string) {
  vi.resetModules();
  delete (globalThis as { _redisConn?: unknown })._redisConn;
  delete (globalThis as { _importQueue?: unknown })._importQueue;
  process.env.REDIS_URL = url;
  return import('../queues');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('queues with a wrong REDIS_URL (K1)', () => {
  it('reports the queue down quickly when nothing listens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await load('redis://127.0.0.1:1');
    const started = Date.now();
    expect(await q.importQueueReady()).toBe(false);
    // Routes check first, so a request ends in well under a second.
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('stops waiting on a job after QUEUE_TIMEOUT_MS', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await load('redis://127.0.0.1:1');
    const started = Date.now();
    await expect(q.addImportJob('parse-import', { importRunId: 'r1' })).rejects.toBeInstanceOf(q.QueueUnavailableError);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it('gives up within the time limit when Redis never answers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const q = await load(`redis://127.0.0.1:${silentPort}`);
    const started = Date.now();
    expect(await q.importQueueReady()).toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 15_000);

  it('answers a failed job with a plain 503', async () => {
    const q = await load('redis://127.0.0.1:1');
    const res = q.queueFailure(new q.QueueUnavailableError());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe(q.QUEUE_DOWN_MESSAGE);
    expect(() => q.queueFailure(new Error('other'))).toThrow('other');
  });
});
