import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';

const { dueTaskIds, runScheduledTask, getAIClient } = vi.hoisted(() => ({
  dueTaskIds: vi.fn(),
  runScheduledTask: vi.fn(),
  getAIClient: vi.fn(() => ({ client: {}, provider: { name: 'groq', defaultModel: 'm' } })),
}));

vi.mock('@koora/agent', () => ({ dueTaskIds, runScheduledTask }));
vi.mock('@platform/ai', () => ({ getAIClient }));

import { agentTasksProcessor } from '../agentTasks';

const job = {} as Job;

beforeEach(() => vi.clearAllMocks());

describe('agentTasksProcessor', () => {
  it('does nothing, and needs no AI client, when no task is due', async () => {
    dueTaskIds.mockResolvedValue([]);
    expect(await agentTasksProcessor(job)).toEqual({ due: 0, results: [] });
    expect(getAIClient).not.toHaveBeenCalled();
  });

  it('runs each due task in turn and keeps going after a failure', async () => {
    const now = new Date('2026-12-14T06:05:00Z');
    dueTaskIds.mockResolvedValue(['t1', 't2']);
    runScheduledTask
      .mockResolvedValueOnce({ status: 'failed', message: 'Failed: boom' })
      .mockResolvedValueOnce({ status: 'applied', message: 'Ran' });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await agentTasksProcessor(job, now);
    expect(dueTaskIds).toHaveBeenCalledWith(now);
    expect(result.results).toEqual([
      { taskId: 't1', status: 'failed' },
      { taskId: 't2', status: 'applied' },
    ]);
    expect(runScheduledTask.mock.calls[1]).toEqual(['t2', { client: {}, model: 'm', provider: 'groq', now }]);
    expect(getAIClient).toHaveBeenCalledWith({ containsCustomerData: true });
  });
});
