// Autonomy settings and scheduled agent tasks (F2.3). Every function takes the
// caller's organisation and refuses records from any other.

import { prisma } from '@koora/db';
import type { AgentTask } from '@prisma/client';
import type OpenAI from 'openai';
import type { ProviderName } from '@platform/ai';
import { z } from 'zod';
import { runAgent } from './agent';
import {
  AUTONOMY_LEVELS,
  autoApplyIds,
  autonomyRank,
  effectiveAutonomy,
  isAtLeast,
  type AutonomyLevel,
} from './autonomy';
import { createOrgRedactor } from './redactor';
import { applyVersion, proposeVersion, VersionError } from './versions';
import type { LayoutConfig, WidgetInstance } from './widgets';

type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export interface AutonomySettings {
  /** What applies to this person now. */
  level: AutonomyLevel;
  /** Their own choice; null follows the organisation default. */
  userLevel: AutonomyLevel | null;
  orgDefault: AutonomyLevel;
  orgMax: AutonomyLevel;
}

export async function getAutonomy(organisationId: string, userId: string): Promise<AutonomySettings> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      autonomyLevel: true,
      organisationId: true,
      organisation: { select: { defaultAutonomy: true, maxAutonomy: true } },
    },
  });
  if (!user?.organisation || user.organisationId !== organisationId) throw new VersionError('Not found.', 404);
  const { defaultAutonomy: orgDefault, maxAutonomy: orgMax } = user.organisation;
  return {
    level: effectiveAutonomy({ userLevel: user.autonomyLevel, orgDefault, orgMax }),
    userLevel: user.autonomyLevel,
    orgDefault,
    orgMax,
  };
}

const level = z.enum(AUTONOMY_LEVELS);

export const autonomyUpdateSchema = z
  .object({
    /** Null goes back to the organisation default. */
    userLevel: level.nullable().optional(),
    orgDefault: level.optional(),
    orgMax: level.optional(),
  })
  .strict();

export type AutonomyUpdate = z.infer<typeof autonomyUpdateSchema>;

export async function updateAutonomy(
  caller: { organisationId: string; userId: string; role: Role },
  update: AutonomyUpdate,
): Promise<AutonomySettings> {
  const current = await getAutonomy(caller.organisationId, caller.userId);
  const changesOrg = update.orgDefault !== undefined || update.orgMax !== undefined;
  if (changesOrg && caller.role !== 'OWNER' && caller.role !== 'ADMIN') {
    throw new VersionError('Only owners and admins can change the organisation settings.', 403);
  }

  const orgMax = update.orgMax ?? current.orgMax;
  let orgDefault = update.orgDefault ?? current.orgDefault;
  if (autonomyRank(orgDefault) > autonomyRank(orgMax)) {
    if (update.orgDefault !== undefined) throw new VersionError('The default cannot be above the maximum.', 400);
    // Lowering the maximum pulls the default down with it.
    orgDefault = orgMax;
  }
  if (update.userLevel && autonomyRank(update.userLevel) > autonomyRank(orgMax)) {
    throw new VersionError('Your organisation does not allow that level.', 400);
  }

  await prisma.$transaction([
    ...(changesOrg
      ? [
          prisma.organisation.update({
            where: { id: caller.organisationId },
            data: { defaultAutonomy: orgDefault, maxAutonomy: orgMax },
          }),
        ]
      : []),
    ...(update.userLevel !== undefined
      ? [prisma.user.update({ where: { id: caller.userId }, data: { autonomyLevel: update.userLevel } })]
      : []),
  ]);
  return getAutonomy(caller.organisationId, caller.userId);
}

// ── Scheduled tasks ──────────────────────────────────────────────────────────

export const MAX_TASKS_PER_USER = 10;

export const taskInputSchema = z
  .object({
    layoutId: z.string().min(1),
    prompt: z.string().trim().min(1, 'prompt is required.').max(1000),
    cadence: z.enum(['DAILY', 'WEEKLY']),
    dayOfWeek: z.number().int().min(0).max(6).default(1),
    hour: z.number().int().min(0).max(23).default(6),
    enabled: z.boolean().default(true),
  })
  .strict();

export const taskUpdateSchema = taskInputSchema.omit({ layoutId: true }).partial().strict();

export type TaskInput = z.input<typeof taskInputSchema>;
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

export interface TaskView {
  id: string;
  layoutId: string;
  layoutName: string;
  prompt: string;
  cadence: 'DAILY' | 'WEEKLY';
  dayOfWeek: number;
  hour: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastVersionId: string | null;
}

function toTaskView(task: AgentTask & { layout: { name: string } }): TaskView {
  return {
    id: task.id,
    layoutId: task.layoutId,
    layoutName: task.layout.name,
    prompt: task.prompt,
    cadence: task.cadence,
    dayOfWeek: task.dayOfWeek,
    hour: task.hour,
    enabled: task.enabled,
    lastRunAt: task.lastRunAt?.toISOString() ?? null,
    lastStatus: task.lastStatus,
    lastVersionId: task.lastVersionId,
  };
}

/** The caller's own tasks. */
export async function listTasks(organisationId: string, userId: string): Promise<TaskView[]> {
  const tasks = await prisma.agentTask.findMany({
    where: { organisationId, userId },
    include: { layout: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return tasks.map(toTaskView);
}

export async function createTask(
  caller: { organisationId: string; userId: string },
  input: TaskInput,
): Promise<TaskView> {
  const data = taskInputSchema.parse(input);
  const { level } = await getAutonomy(caller.organisationId, caller.userId);
  if (!isAtLeast(level, 'SCHEDULED')) {
    throw new VersionError('Scheduled tasks need the Scheduled autonomy level.', 403);
  }
  const layout = await prisma.dashboardLayout.findUnique({ where: { id: data.layoutId } });
  if (!layout || layout.organisationId !== caller.organisationId) throw new VersionError('Not found.', 404);
  const count = await prisma.agentTask.count({ where: { userId: caller.userId } });
  if (count >= MAX_TASKS_PER_USER) throw new VersionError(`You can have up to ${MAX_TASKS_PER_USER} tasks.`, 400);

  const task = await prisma.agentTask.create({
    data: { ...data, organisationId: caller.organisationId, userId: caller.userId },
    include: { layout: { select: { name: true } } },
  });
  return toTaskView(task);
}

async function loadOwnTask(caller: { organisationId: string; userId: string }, taskId: string) {
  const task = await prisma.agentTask.findUnique({ where: { id: taskId } });
  if (!task || task.organisationId !== caller.organisationId || task.userId !== caller.userId) {
    throw new VersionError('Not found.', 404);
  }
  return task;
}

export async function updateTask(
  caller: { organisationId: string; userId: string },
  taskId: string,
  update: TaskUpdate,
): Promise<TaskView> {
  await loadOwnTask(caller, taskId);
  const data = taskUpdateSchema.parse(update);
  const task = await prisma.agentTask.update({
    where: { id: taskId },
    data,
    include: { layout: { select: { name: true } } },
  });
  return toTaskView(task);
}

export async function deleteTask(caller: { organisationId: string; userId: string }, taskId: string): Promise<void> {
  await loadOwnTask(caller, taskId);
  await prisma.agentTask.delete({ where: { id: taskId } });
}

/** Whether the task should run in the hour that contains `now` (UTC). */
export function isTaskDue(
  task: Pick<AgentTask, 'enabled' | 'cadence' | 'dayOfWeek' | 'hour' | 'lastRunAt'>,
  now: Date,
): boolean {
  if (!task.enabled || task.hour !== now.getUTCHours()) return false;
  if (task.cadence === 'WEEKLY' && task.dayOfWeek !== now.getUTCDay()) return false;
  // Never twice in the same hour, even if the hourly job fires again.
  return !task.lastRunAt || now.getTime() - task.lastRunAt.getTime() > 50 * 60 * 1000;
}

/** Ids of tasks due now, across all organisations; the worker runs each one. */
export async function dueTaskIds(now: Date): Promise<string[]> {
  const candidates = await prisma.agentTask.findMany({ where: { enabled: true, hour: now.getUTCHours() } });
  return candidates.filter((t) => isTaskDue(t, now)).map((t) => t.id);
}

export interface TaskRunDeps {
  client: OpenAI;
  model: string;
  provider?: ProviderName | 'unknown';
  now?: Date;
}

export interface TaskRunResult {
  status: 'applied' | 'proposed' | 'no_changes' | 'skipped' | 'failed';
  message: string;
  versionId?: string;
}

/**
 * Runs one scheduled task for its owner: safe changes are applied with undo,
 * the rest wait in the dashboard's history for review.
 */
export async function runScheduledTask(taskId: string, deps: TaskRunDeps): Promise<TaskRunResult> {
  const now = deps.now ?? new Date();
  const task = await prisma.agentTask.findUnique({
    where: { id: taskId },
    include: {
      layout: { select: { name: true, layoutConfig: true, organisationId: true } },
      user: { select: { autonomyLevel: true, memberships: { select: { organisationId: true, role: true } } } },
      organisation: { select: { defaultAutonomy: true, maxAutonomy: true } },
    },
  });
  if (!task) return { status: 'skipped', message: 'Task not found.' };

  const finish = async (result: TaskRunResult) => {
    await prisma.agentTask.update({
      where: { id: task.id },
      data: { lastRunAt: now, lastStatus: result.message.slice(0, 300), lastVersionId: result.versionId ?? null },
    });
    return result;
  };

  // The owner may be working in another organisation (F4.2); what counts is that they still belong to this one.
  const org = task.organisation;
  const membership = task.user.memberships.find((m) => m.organisationId === task.organisationId);
  if (!membership || task.layout.organisationId !== task.organisationId) {
    return finish({ status: 'skipped', message: 'Skipped: the task owner left the organisation.' });
  }
  // A Viewer changes no dashboards (O3), so neither does a task they set up before.
  if (membership.role === 'VIEWER') {
    return finish({ status: 'skipped', message: 'Skipped: the task owner is now a Viewer.' });
  }
  const level = effectiveAutonomy({ userLevel: task.user.autonomyLevel, orgDefault: org.defaultAutonomy, orgMax: org.maxAutonomy });
  if (!isAtLeast(level, 'SCHEDULED')) {
    return finish({ status: 'skipped', message: 'Skipped: autonomy is below Scheduled.' });
  }

  try {
    const widgets = ((task.layout.layoutConfig as unknown as LayoutConfig | null)?.widgets ?? []) as WidgetInstance[];
    const redactor = await createOrgRedactor(task.organisationId);
    const result = await runAgent({
      organisationId: task.organisationId,
      prompt: task.prompt,
      layout: { widgets },
      layoutName: task.layout.name,
      client: deps.client,
      model: deps.model,
      provider: deps.provider,
      redactor,
      source: 'agent-task',
    });
    // A scheduled task always works on its own dashboard, never a new one.
    const version = await proposeVersion({
      organisationId: task.organisationId,
      userId: task.userId,
      layoutId: task.layoutId,
      prompt: task.prompt,
      message: result.message,
      items: result.items,
      taskId: task.id,
    });
    if (result.items.length === 0) {
      return finish({ status: 'no_changes', message: 'Ran: no changes needed.', versionId: version.id });
    }

    const autoIds = autoApplyIds(level, result.items).filter((id) => version.pendingItemIds.includes(id));
    const applied = autoIds.length
      ? (await applyVersion({
          organisationId: task.organisationId,
          userId: task.userId,
          versionId: version.id,
          itemIds: autoIds,
        })).version
      : version;
    const waiting = applied.pendingItemIds.length;
    const parts = [
      autoIds.length ? `applied ${autoIds.length} change${autoIds.length === 1 ? '' : 's'}` : null,
      waiting ? `${waiting} waiting for review` : null,
    ].filter(Boolean);
    return finish({
      status: autoIds.length ? 'applied' : 'proposed',
      message: `Ran: ${parts.join(', ')}.`,
      versionId: version.id,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return finish({ status: 'failed', message: `Failed: ${message}` });
  }
}
