import type OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { memberOfOrganisation, prisma } from '@koora/db';
import {
  runToolLoop,
  DEFAULT_MAX_STEPS,
  DEFAULT_TOKEN_BUDGET,
  type LoopTool,
  type ProviderName,
  type Redactor,
  type ToolCallRecord,
  type ToolLoopStopReason,
} from '@platform/ai';
import type { LayoutConfig } from './widgets';
import { diffLayouts, type ChangeItem } from './layout';
import { buildTools, type AgentContext } from './tools';
import { loadApprovedMetrics } from './registry';

export interface RunAgentParams {
  organisationId: string;
  prompt: string;
  /** Earlier turns of the conversation, oldest first. */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** The dashboard the agent edits. */
  layout: LayoutConfig;
  layoutName?: string;
  client: OpenAI;
  model: string;
  provider?: ProviderName | 'unknown';
  redactor: Redactor;
  maxSteps?: number;
  tokenBudget?: number;
  onToolCall?: (record: ToolCallRecord) => void;
  /** Adds tools from later features; receives the run's context. */
  extraTools?: (ctx: AgentContext) => LoopTool[];
  source?: string;
}

export interface AgentRunResult {
  message: string;
  /** Every reviewable change: layout diff first, then proposals. */
  items: ChangeItem[];
  layoutBefore: LayoutConfig;
  layoutAfter: LayoutConfig;
  newDashboardName?: string;
  calls: ToolCallRecord[];
  steps: number;
  tokensUsed: number;
  stopReason: ToolLoopStopReason;
}

export function buildSystemPrompt(layoutName: string | undefined, today: Date): string {
  return `You are Koora's dashboard agent. Koora is a people analytics platform for HR leaders.
Today is ${today.toISOString().slice(0, 10)}. You are editing the dashboard "${layoutName ?? 'My Dashboard'}".

You work only through tools. Your changes are shown to the person as a preview before or after they apply, so make them directly with the tools instead of describing them.

How to work:
- Call get_dashboard first when the request touches the current dashboard.
- Call list_metrics to see widget types and metrics. Call describe_fields before writing a metricConfig.
- When asked to build a dashboard about a topic, add 5 to 8 relevant widgets: KPI cards first, then charts, then tables. Prefer built-in widget types; add custom-card widgets for anything they do not cover.
- Map a requested period onto widgets: "last 30 days" is dateRange "30d", "last 90 days" or "this quarter" is "90d", "last year" is "12m". For a custom card set metricConfig.dateField and dateWindow (last_30, last_90, last_365) and ignoreFilters true instead; without ignoreFilters the dashboard's dates replace the card's period.
- To divide one number by another (per head, per open role, a rate over a period such as yearly attrition), use aggregation "ratio" with measure, denominator and, for a percentage, percent: true. Window the top with dateField and dateWindow; leave denominator.dateField out to divide by today's total. Use "distinct_count" to count different values of a groupable field.
- To change how a custom card looks (chart type, order, how many groups, colour, big number, value labels), pass only those settings in config.visual with update_widget; leave the metric alone.
- To set a target ("time to fill should be 30 days"), pass config.target with update_widget, and say which way is better. Never make up a target the person did not give.
- Use run_metric to check numbers before you talk about them. Never invent a number.
- Use propose_metric only when the person asks for a new metric to keep. Use schedule_report only when asked to send something by email.
- Only remove widgets when asked, or when they duplicate one another.
- When asked why a number changed, call explain_change. Name the biggest contributors with their numbers and the month it moved, then offer to pin the chart. Add pinWidget with add_widget only if the person asks for it.
- When asked to improve, tidy or check the dashboard, call audit_dashboard and make the fixes it lists that help. Say what you fixed and what you left alone.
- Ids that look like [PERSON_1] or [EMAIL_1] stand for real values; pass them through unchanged.

When you are done, reply in two to four plain sentences saying what you changed and why. Do not output JSON.`;
}

let runCounter = 0;

/**
 * One agent request: runs the tool loop over a working copy of the layout and
 * returns the changes for review. Nothing is saved; see versions.ts.
 */
export async function runAgent(params: RunAgentParams): Promise<AgentRunResult> {
  const { organisationId, redactor } = params;
  const runId = `${Date.now().toString(36)}${(++runCounter).toString(36)}`;
  let idCounter = 0;

  const [orgMetrics, members] = await Promise.all([
    loadApprovedMetrics(organisationId),
    prisma.user.findMany({ where: memberOfOrganisation(organisationId), select: { email: true } }),
  ]);

  const layoutBefore: LayoutConfig = { widgets: params.layout.widgets.map((w) => ({ ...w })) };
  const ctx: AgentContext = {
    organisationId,
    layout: layoutBefore,
    proposals: [],
    orgMetrics,
    memberEmails: members.map((m) => m.email),
    nextId: (prefix) => `${prefix}-${runId}-${(++idCounter).toString(36)}`,
  };
  ctx.extraTools = params.extraTools?.(ctx);

  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    { role: 'system', content: buildSystemPrompt(params.layoutName, new Date()) },
    ...(params.history ?? []).slice(-10).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
    { role: 'user', content: params.prompt },
  ]);

  const result = await runToolLoop({
    client: params.client,
    model: params.model,
    provider: params.provider,
    messages,
    tools: buildTools(ctx),
    maxSteps: params.maxSteps ?? DEFAULT_MAX_STEPS,
    tokenBudget: params.tokenBudget ?? DEFAULT_TOKEN_BUDGET,
    transformArgs: (json) => redactor.restore(json),
    transformResult: (json) => redactor.redact(json),
    onToolCall: params.onToolCall,
    source: params.source ?? 'agent',
  });

  const layoutAfter = ctx.layout;
  const baseline = ctx.newDashboardName ? { widgets: [] } : layoutBefore;
  const items: ChangeItem[] = [...diffLayouts(baseline, layoutAfter), ...ctx.proposals];

  return {
    message: redactor.restore(result.message).trim(),
    items,
    layoutBefore: baseline,
    layoutAfter,
    ...(ctx.newDashboardName ? { newDashboardName: ctx.newDashboardName } : {}),
    calls: result.calls,
    steps: result.steps,
    tokensUsed: result.tokensUsed,
    stopReason: result.stopReason,
  };
}
