import { auth } from '@clerk/nextjs/server';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { canEdit } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';
import { parseBody } from '@/lib/validation';
import {
  getAIClient,
  AIRateLimitError,
  AIAuthError,
  parseAIError,
} from '@platform/ai';
import { createOrgRedactor } from '@/lib/ai/privacy';
import { askKoora, busyMessage } from '@/lib/ai/askKoora';
import { filterValuesSchema } from '@/lib/widgets/query';

// ── SSE helpers ───────────────────────────────────────────────────────────────

type SseEvent =
  | { type: 'chunk'; content: string }
  | { type: 'done' }
  | { type: 'action'; action: string; widgetType: string; config: Record<string, unknown> }
  | { type: 'error'; message: string };

function sseEncode(encoder: TextEncoder, event: SseEvent): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
}

// Allows one level of nesting: the model writes "config":{}.
const WIDGET_ACTION = /\{[^{}]*"action"\s*:\s*"add_widget"(?:[^{}]|\{[^{}]*\})*\}/;

function extractWidgetAction(
  text: string,
): { action: string; widgetType: string; config: Record<string, unknown> } | null {
  const match = text.match(WIDGET_ACTION);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as {
      action: string;
      widgetType: string;
      config?: Record<string, unknown>;
    };
    if (parsed.action === 'add_widget' && parsed.widgetType) {
      return { action: parsed.action, widgetType: parsed.widgetType, config: parsed.config ?? {} };
    }
  } catch {
    // ignore malformed action blocks
  }
  return null;
}

// ── POST /api/copilot ─────────────────────────────────────────────────────────

const copilotRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'message is required.')
    .transform((s) => s.slice(0, 2000)),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string(),
      }),
    )
    .optional(),
  /** The dashboard's dates and filters, so answers cover what the person is looking at. */
  view: filterValuesSchema.optional(),
});

export async function POST(request: NextRequest) {
  const { userId: clerkId } = await auth();
  if (!clerkId) {
    return new Response('Unauthorized', { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { clerkId },
    select: { organisationId: true, role: true },
  });
  if (!user?.organisationId) {
    return new Response('No organisation linked.', { status: 400 });
  }
  if (!canEdit(user.role)) return viewerForbidden();

  const parsed = await parseBody(request, copilotRequestSchema);
  if ('error' in parsed) return parsed.error;
  const { message } = parsed.data;

  const conversationHistory = (parsed.data.conversationHistory ?? []).slice(-6);
  // F1.5: names, emails and IDs typed by the user become tokens; the reply is restored.
  const redactor = await createOrgRedactor(user.organisationId);
  const { client, provider } = getAIClient({ containsCustomerData: true });
  const organisationId = user.organisationId;

  const encoder = new TextEncoder();

  const readable = new ReadableStream({
    async start(controller) {
      const send = (event: SseEvent) => controller.enqueue(sseEncode(encoder, event));
      try {
        const answer = await askKoora({
          organisationId,
          question: message,
          history: conversationHistory,
          view: parsed.data.view,
          client,
          model: provider.defaultModel,
          provider: provider.name,
          redactor,
        });
        const widgetAction = extractWidgetAction(answer.message);
        const text = widgetAction ? answer.message.replace(WIDGET_ACTION, '').trim() : answer.message;
        send({ type: 'chunk', content: text });
        if (widgetAction) send({ type: 'action', ...widgetAction });
        send({ type: 'done' });
      } catch (err) {
        const parsedErr = parseAIError(err, provider.name);
        if (parsedErr instanceof AIAuthError) {
          controller.error(parsedErr);
          return;
        }
        if (!(parsedErr instanceof AIRateLimitError)) console.error('[ask] failed', parsedErr);
        send({
          type: 'error',
          message: parsedErr instanceof AIRateLimitError ? busyMessage(parsedErr) : "Koora couldn't answer that. Try again in a moment.",
        });
        send({ type: 'done' });
      } finally {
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
