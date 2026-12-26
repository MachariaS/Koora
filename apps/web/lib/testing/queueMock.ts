import { NextResponse } from 'next/server';

type Queue = { add: (...args: never[]) => unknown };

/**
 * A stand-in for '@/lib/queues' in route tests: jobs go to the test's queue and
 * the queue reads as reachable, unless a test sets `down` (K1).
 */
export function queueMock(queue: () => Queue, state: { down?: boolean } = {}) {
  const QUEUE_DOWN_MESSAGE = 'Koora could not reach its import service, so nothing was started. Try again in a minute.';
  class QueueUnavailableError extends Error {}
  const queueDownResponse = () => NextResponse.json({ error: QUEUE_DOWN_MESSAGE }, { status: 503 });
  return {
    IMPORT_JOB_OPTIONS: {},
    QUEUE_DOWN_MESSAGE,
    QueueUnavailableError,
    getImportQueue: () => queue(),
    importQueueReady: async () => !state.down,
    addImportJob: async (name: string, data: unknown, opts: unknown = {}) => {
      if (state.down) throw new QueueUnavailableError(QUEUE_DOWN_MESSAGE);
      return (queue().add as (...args: unknown[]) => unknown)(name, data, opts);
    },
    queueDownResponse,
    queueFailure: (err: unknown) => {
      if (err instanceof QueueUnavailableError) return queueDownResponse();
      throw err;
    },
  };
}
