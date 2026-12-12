import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { runAgent, createOrgRedactor, type AgentRunResult } from '@koora/agent';
import { getAIClient, parseAIError, AIRateLimitError } from '@platform/ai';
import { layoutConfigSchema, parseBody, widgetInstanceSchema } from '@/lib/validation';

// The tool loop makes up to 12 model calls.
export const maxDuration = 60;

const agentRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'prompt is required.').max(2000),
  /** The dashboard being edited; omitted before its first save. */
  layoutId: z.string().min(1).nullish(),
  /** The canvas's current widgets, which may be ahead of the last autosave. */
  widgets: z.array(widgetInstanceSchema).max(60).optional(),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(5000) }))
    .max(20)
    .optional(),
});

type AgentEvent =
  | { type: 'step'; tool: string; ok: boolean }
  | { type: 'result'; result: PublicResult }
  | { type: 'error'; message: string }
  | { type: 'done' };

/** What the browser needs; tool arguments and results stay on the server. */
export type PublicResult = Omit<AgentRunResult, 'calls'> & { toolCalls: number };

function toPublic(result: AgentRunResult): PublicResult {
  const { calls, ...rest } = result;
  return { ...rest, toolCalls: calls.length };
}

export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { id: true, organisationId: true },
  });
  if (!user?.organisationId) {
    return NextResponse.json({ error: 'No organisation linked.' }, { status: 400 });
  }
  const organisationId = user.organisationId;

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

  const redactor = await createOrgRedactor(organisationId);
  const { client, provider } = getAIClient({ containsCustomerData: true });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const send = (event: AgentEvent) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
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
        send({ type: 'result', result: toPublic(result) });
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
