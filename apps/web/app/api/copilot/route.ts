import { auth } from '@clerk/nextjs/server';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@koora/db';
import { canEdit } from '@koora/agent';
import { viewerForbidden } from '@/lib/agent/session';
import { parseBody } from '@/lib/validation';
import {
  getHeadcount,
  getAttritionRate,
  getHiresByPeriod,
  getTimeToFill,
  getOfferAcceptanceRate,
  getPipelineFunnel,
  getHeadcountByDepartment,
} from '@koora/analytics';
import {
  getAIClient,
  willExceedContext,
  AIRateLimitError,
  AIAuthError,
  parseAIError,
  logPrompt,
} from '@platform/ai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createOrgRedactor } from '@/lib/ai/privacy';

// ── Build system prompt with live metrics ─────────────────────────────────────

async function buildSystemPrompt(organisationId: string): Promise<string> {
  const now = new Date();
  const ninetyDaysAgo = new Date(now);
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

  const [headcount, attrition, hires, timeToFill, offerAcceptance, pipeline, deptBreakdown] =
    await Promise.all([
      getHeadcount(organisationId),
      getAttritionRate(organisationId, ninetyDaysAgo, now),
      getHiresByPeriod(organisationId, ninetyDaysAgo, now),
      getTimeToFill(organisationId),
      getOfferAcceptanceRate(organisationId, ninetyDaysAgo, now),
      getPipelineFunnel(organisationId),
      getHeadcountByDepartment(organisationId),
    ]);

  const topDepts = deptBreakdown
    .slice(0, 5)
    .map((d) => `${d.department}: ${d.count}`)
    .join(', ');

  const pipelineTop = pipeline
    .slice(0, 4)
    .map((p) => `${p.stage}: ${p.count}`)
    .join(', ');

  const metricsJson = JSON.stringify({
    headcount,
    newHiresLast90Days: hires,
    attritionRatePct: attrition.toFixed(1),
    // Nothing measured is said so, never shown as 0 (K7).
    avgDaysToFill: timeToFill ?? 'no roles filled in the last 90 days',
    offerAcceptanceRatePct: offerAcceptance === null ? 'no offers in the last 90 days' : offerAcceptance.toFixed(1),
    topDepartments: topDepts || 'N/A',
    hiringPipeline: pipelineTop || 'N/A',
  });

  return `You are an AI copilot for Koora, a people analytics platform.
You help HR directors and CHROs understand their workforce data.

Current organisation metrics (as of ${now.toISOString().split('T')[0]}):
${metricsJson}

Guidelines:
- Answer questions directly from the metrics above when possible
- If asked to visualise something, respond with a JSON action block on its own line:
  {"action":"add_widget","widgetType":"<type>","config":{}}
  Valid widget types: kpi-headcount, kpi-attrition, kpi-hires, kpi-time-to-fill, kpi-offer-acceptance,
  chart-headcount-trend, chart-department-breakdown, chart-pipeline-funnel, chart-hires-vs-attrition
- Keep answers concise — 2-4 sentences for factual questions
- If you don't have the data to answer, say so clearly rather than guessing
- Never make up specific numbers that aren't in the metrics above
- Tone: professional, direct, confident — you're talking to a senior HR leader`;
}

// ── SSE helpers ───────────────────────────────────────────────────────────────

type SseEvent =
  | { type: 'chunk'; content: string }
  | { type: 'done' }
  | { type: 'action'; action: string; widgetType: string; config: Record<string, unknown> }
  | { type: 'error'; message: string };

function sseEncode(encoder: TextEncoder, event: SseEvent): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
}

function extractWidgetAction(
  text: string,
): { action: string; widgetType: string; config: Record<string, unknown> } | null {
  const match = text.match(/\{[^{}]*"action"\s*:\s*"add_widget"[^{}]*\}/);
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

  const MAX_HISTORY = 20;
  const MAX_MSG_LEN = 5000;
  const conversationHistory = (parsed.data.conversationHistory ?? [])
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MSG_LEN) }));

  const [systemPrompt, redactor] = await Promise.all([
    buildSystemPrompt(user.organisationId),
    createOrgRedactor(user.organisationId),
  ]);
  const { client, provider } = getAIClient({ containsCustomerData: true });

  const history: ChatCompletionMessageParam[] = [
    ...conversationHistory.map(
      (m) => ({ role: m.role, content: m.content }) as ChatCompletionMessageParam,
    ),
    { role: 'user', content: message },
  ];

  // Trim oldest history entries to keep within context window
  while (
    history.length > 1 &&
    willExceedContext(
      [{ role: 'system', content: systemPrompt }, ...history],
      provider,
      500,
    )
  ) {
    history.shift();
  }

  // F1.5: names, emails and IDs typed by the user become tokens; the reply is restored below.
  const messages = redactor.redactMessages([
    { role: 'system', content: systemPrompt },
    ...history,
  ]);
  logPrompt('copilot', provider.name, messages);

  const encoder = new TextEncoder();

  const readable = new ReadableStream({
    async start(controller) {
      try {
        const stream = await client.chat.completions.create({
          model: provider.defaultModel,
          max_tokens: 500,
          messages,
          stream: true,
        });

        let fullText = '';
        const restorer = redactor.streamRestorer();
        const emit = (text: string) => {
          if (!text) return;
          fullText += text;
          controller.enqueue(sseEncode(encoder, { type: 'chunk', content: text }));
        };

        for await (const chunk of stream) {
          const delta = chunk.choices[0]?.delta?.content;
          if (delta) emit(restorer.push(delta));
        }
        emit(restorer.flush());

        const widgetAction = extractWidgetAction(fullText);
        if (widgetAction) {
          controller.enqueue(sseEncode(encoder, { type: 'action', ...widgetAction }));
        }

        controller.enqueue(sseEncode(encoder, { type: 'done' }));
      } catch (err) {
        const parsed = parseAIError(err, provider.name);

        if (parsed instanceof AIRateLimitError) {
          controller.enqueue(
            sseEncode(encoder, { type: 'error', message: 'AI is busy, try again in a moment' }),
          );
          controller.enqueue(sseEncode(encoder, { type: 'done' }));
        } else if (parsed instanceof AIAuthError) {
          controller.error(parsed);
          return;
        } else {
          controller.enqueue(
            sseEncode(encoder, { type: 'error', message: 'Something went wrong' }),
          );
          controller.enqueue(sseEncode(encoder, { type: 'done' }));
        }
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
