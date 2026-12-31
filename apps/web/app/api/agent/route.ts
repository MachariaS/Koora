import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import {
  applyVersion,
  autoApplyIds,
  createOrgRedactor,
  getAutonomy,
  getVersion,
  isFeatureEnabled,
  proposeVersion,
  rejectVersion,
  runAgent,
  type ApplyResult,
  type AutonomyLevel,
  type VersionView,
  VersionError,
} from '@koora/agent';
import { getAIClient, parseAIError, AIRateLimitError, busyMessage } from '@platform/ai';
import { layoutConfigSchema, parseBody, widgetInstanceSchema } from '@/lib/validation';
import { requireEditor, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

// The tool loop makes up to 12 model calls, and stops itself RUN_DEADLINE_MS
// after the request starts so the answer arrives before this limit (K4).
export const maxDuration = 60;
const RUN_DEADLINE_MS = 50_000;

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
  /** The proposal on screen, not applied yet: this request carries on from it (D3.1). */
  pending: z.object({ versionId: z.string().min(1), itemIds: z.array(z.string().min(1)).max(100) }).optional(),
  /** The card the request is about. */
  focusWidgetId: z.string().min(1).max(100).optional(),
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
  const deadline = Date.now() + RUN_DEADLINE_MS;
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

  // The changes being followed up come from our own record, never from the browser.
  let pending: { items: VersionView['items']; newDashboardName?: string } | undefined;
  if (body.pending) {
    try {
      const version = await getVersion(organisationId, body.pending.versionId);
      if (version.layoutId && version.layoutId !== body.layoutId) throw new VersionError('Those changes belong to another dashboard.', 409);
      const wanted = new Set(body.pending.itemIds.filter((id) => version.pendingItemIds.includes(id)));
      const items = version.items.filter((i) => wanted.has(i.id));
      // Once part of a new dashboard is applied, it has an id and is the one being edited.
      const newDashboardName = version.layoutId ? null : version.newDashboardName;
      if (items.length) pending = { items, ...(newDashboardName ? { newDashboardName } : {}) };
    } catch (err) {
      return versionErrorResponse(err);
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
          pending,
          focusWidgetId: body.focusWidgetId,
          client,
          model: provider.defaultModel,
          provider: provider.name,
          redactor,
          onToolCall: (call) => send({ type: 'step', tool: call.name, ok: !call.error }),
          deadline,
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
        // The new proposal holds everything still wanted from the old one, so the old one closes.
        if (body.pending) {
          await rejectVersion(organisationId, body.pending.versionId).catch((err: unknown) => {
            if (!(err instanceof VersionError)) throw err;
          });
        }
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
              ? busyMessage(aiError)
              : aiError.statusCode === 413
                ? 'This request is larger than Koora’s AI plan allows. Trying again will not help; please contact support.'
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
