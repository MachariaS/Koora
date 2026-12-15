import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import {
  applyVersion,
  autoApplyIds,
  createOrgRedactor,
  getAutonomy,
  isFeatureEnabled,
  proposeVersion,
  runAgent,
  type ApplyResult,
  type AutonomyLevel,
  type VersionView,
} from '@koora/agent';
import { getAIClient, parseAIError, AIRateLimitError } from '@platform/ai';
import { layoutConfigSchema, parseBody, widgetInstanceSchema } from '@/lib/validation';
import { requireEditor } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

// The tool loop makes up to 12 model calls.
export const maxDuration = 60;

const agentRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'prompt is required.').max(2000),
  /** The dashboard being edited; omitted before its first save. */
  layoutId: z.string().min(1).nullish(),
  /** The canvas's current widgets, which may be ahead of the last autosave. */
  widgets: z.array(widgetInstanceSchema).max(60).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(5000),
      }),
    )
    .max(20)
    .optional(),
});

type AgentEvent =
  | { type: 'step'; tool: string; ok: boolean }
  | { type: 'result'; result: PublicResult }
  | { type: 'error'; message: string }
  | { type: 'done' };

/** What the browser needs; tool arguments and results stay on the server. */
export interface PublicResult {
  message: string;
  /** The stored proposal to preview, apply or reject. */
  version: VersionView;
  /** The person's autonomy level; at Suggest the preview has no apply buttons. */
  autonomy: AutonomyLevel;
  /** Safe changes applied straight away at Auto with undo and above. */
  autoApplied?: ApplyResult;
  steps: number;
  toolCalls: number;
  stopReason: string;
}

export async function POST(request: NextRequest) {
  const user = await requireEditor();
  if (user instanceof NextResponse) return user;
  const organisationId = user.organisationId;
  if (!(await isFeatureEnabled(organisationId, 'agent'))) {
    return NextResponse.json({ error: 'The agent is turned off for this organisation.' }, { status: 403 });
  }

  const parsed = await parseBody(request, agentRequestSchema);
  if ('error' in parsed) return parsed.error;
  const body = parsed.data;

  let layoutName: string | undefined;
  let widgets = body.widgets;
  if (body.layoutId) {
    const layout = await prisma.dashboardLayout.findUnique({
      where: { id: body.layoutId },
      select: { organisationId: true, name: true, layoutConfig: true },
    });
    if (!layout || layout.organisationId !== organisationId) {
      return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    }
    layoutName = layout.name;
    if (!widgets) {
      const saved = layoutConfigSchema.safeParse(layout.layoutConfig);
      widgets = saved.success ? saved.data.widgets : [];
    }
  }

  const { level: autonomy } = await getAutonomy(organisationId, user.id);
  const redactor = await createOrgRedactor(organisationId);
  const { client, provider } = getAIClient({ containsCustomerData: true });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const send = (event: AgentEvent) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      try {
        const result = await runAgent({
          organisationId,
          prompt: body.prompt,
          history: body.history,
          layout: { widgets: widgets ?? [] },
          layoutName,
          client,
          model: provider.defaultModel,
          provider: provider.name,
          redactor,
          onToolCall: (call) => send({ type: 'step', tool: call.name, ok: !call.error }),
        });
        const version = await proposeVersion({
          organisationId,
          userId: user.id,
          layoutId: body.layoutId ?? null,
          prompt: body.prompt,
          message: result.message,
          items: result.items,
          newDashboardName: result.newDashboardName,
        });
        const autoIds = autoApplyIds(autonomy, result.items).filter((id) => version.pendingItemIds.includes(id));
        const autoApplied = autoIds.length
          ? await applyVersion({
              organisationId,
              userId: user.id,
              versionId: version.id,
              itemIds: autoIds,
              layoutId: body.layoutId ?? null,
              widgets,
            })
          : undefined;
        if (autoApplied) {
          await audit(
            { id: user.id, organisationId },
            'agent.auto_apply',
            { type: 'dashboard', id: autoApplied.layout.id, label: autoApplied.layout.name },
            { request: body.prompt.slice(0, 200), changes: autoIds.length },
            { actorType: 'AGENT' },
          );
        }
        send({
          type: 'result',
          result: {
            message: result.message,
            version: autoApplied?.version ?? version,
            autonomy,
            ...(autoApplied && { autoApplied }),
            steps: result.steps,
            toolCalls: result.calls.length,
            stopReason: result.stopReason,
          },
        });
      } catch (err) {
        const aiError = parseAIError(err, provider.name);
        console.error('[agent] run failed:', aiError.message);
        send({
          type: 'error',
          message:
            aiError instanceof AIRateLimitError
              ? 'AI is busy, try again in a moment.'
              : 'The agent could not finish. Try again.',
        });
      } finally {
        send({ type: 'done' });
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
}
