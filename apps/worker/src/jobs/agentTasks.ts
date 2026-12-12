import type { Job } from 'bullmq';
import { dueTaskIds, runScheduledTask, type TaskRunResult } from '@koora/agent';
import { getAIClient } from '@platform/ai';

export interface AgentTasksResult {
  due: number;
  results: Array<{ taskId: string; status: TaskRunResult['status'] }>;
}

/**
 * Hourly: runs every scheduled agent task due this hour (F2.3). Tasks run one
 * after another so a busy hour cannot flood the AI provider; a failed task is
 * recorded on the task and the rest still run.
 */
export async function agentTasksProcessor(_job: Job, now = new Date()): Promise<AgentTasksResult> {
  const ids = await dueTaskIds(now);
  if (ids.length === 0) return { due: 0, results: [] };

  const { client, provider } = getAIClient({ containsCustomerData: true });
  const results: AgentTasksResult['results'] = [];
  for (const taskId of ids) {
    const result = await runScheduledTask(taskId, {
      client,
      model: provider.defaultModel,
      provider: provider.name,
      now,
    });
    if (result.status === 'failed') console.error(`[agent-tasks] ${taskId}: ${result.message}`);
    results.push({ taskId, status: result.status });
  }
  console.log(`[agent-tasks] ran ${ids.length} task(s)`);
  return { due: ids.length, results };
}
