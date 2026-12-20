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
import { applyLayoutItems, describeItem, diffLayouts, isLayoutItem, widgetLabel, type ChangeItem } from './layout';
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
  /** Changes shown to the person but not applied yet: this request carries on from them (D3.1). */
  pending?: { items: ChangeItem[]; newDashboardName?: string };
  /** The card the request is about, when the person picked one. */
  focusWidgetId?: string;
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

export interface PromptContext {
  /** Carried-over changes that are not on the canvas, e.g. a proposed metric. */
  pending?: { proposals: string[] };
  focus?: { id: string; title: string };
}

export function buildSystemPrompt(layoutName: string | undefined, today: Date, context: PromptContext = {}): string {
  const { pending, focus } = context;
  const situation = [
    pending &&
      `Your last changes are shown as a preview and not applied yet. get_dashboard already includes them, so keep working from there and do not add them again. ${
        pending.proposals.length ? `Also waiting for review: ${pending.proposals.join('; ')}. ` : ''
      }If the person wants to start over, call discard_pending_changes.`,
    focus && `The request is about the widget ${JSON.stringify(focus.title)} (id ${focus.id}) unless it clearly says otherwise. Change that one; add another card only if its metric is fixed.`,
  ].filter(Boolean);
  return `You are Koora's dashboard agent. Koora is a people analytics platform for HR leaders.
Today is ${today.toISOString().slice(0, 10)}. You are editing the dashboard "${layoutName ?? 'My Dashboard'}".

You work only through tools. Your changes are shown to the person as a preview before or after they apply, so make them directly with the tools instead of describing them.${situation.length ? `\n\n${situation.join('\n')}` : ''}

How to work:
- Call get_dashboard first when the request touches the current dashboard.
- Call list_metrics to see widget types and metrics. Call describe_fields before writing a metricConfig.
- When asked to build a dashboard about a topic, add 5 to 8 relevant widgets: KPI cards first, then charts, then tables. Prefer built-in widget types; add custom-card widgets for anything they do not cover.
- Map a requested period onto widgets: "last 30 days" is dateRange "30d", "last 90 days" or "this quarter" is "90d", "last year" is "12m". For a new custom card set metricConfig.dateField and dateWindow (last_30, last_90, last_365) and ignoreFilters true instead; without ignoreFilters the dashboard's dates replace the card's period.
- For a named period such as Q4 or March, set dateWindow "custom" with dateFrom and dateTo, and ignoreFilters true. Quarters are calendar quarters (Q4 is October to December) of the most recent one that has started, unless the person says otherwise. Say which dates you used.
- A chart by two things ("exits by cadre and county as a stacked bar") is a custom-card with groupBy, splitBy and visual.chart.
- To edit a custom card ("make it monthly", "only clinical staff", "by county instead"), call update_widget with config.metricChanges and only what changes. "Monthly" means a date in groupBy with dateLevel month; if the card has another breakdown, keep it as splitBy. Update the title when it no longer describes the card.
- Before filtering by a text or list value, call find_values to get the exact values. If nothing fits what the person said, tell them which values exist instead of guessing.
- A built-in widget's metric and breakdown are fixed. If the person wants it changed in a way its options do not allow, add a custom-card that does and say so.
- A board pack is a new dashboard (create_dashboard) of 6 to 8 cards for one period: headcount, hires, exits, attrition, open roles, and the main breakdowns, as far as the data covers them. Use custom cards so every number covers that period, and say what had no data.
- To divide one number by another (per head, per open role, a rate over a period such as yearly attrition), use aggregation "ratio" with measure, denominator and, for a percentage, percent: true. Window the top with dateField and dateWindow; leave denominator.dateField out to divide by today's total. Use "distinct_count" to count different values of a groupable field.
- To change how a custom card looks (chart type, order, how many groups, colour, big number, value labels), pass only those settings in config.visual with update_widget; leave the metric alone.
- To set a target ("time to fill should be 30 days"), pass config.target with update_widget, and say which way is better. Never make up a target the person did not give.
- Use run_metric to check numbers before you talk about them. Never invent a number.
- Use propose_metric only when the person asks for a new metric to keep. Use schedule_report only when asked to send something by email.
- Only remove widgets when asked, or when they duplicate one another.
- When asked why a number changed, call explain_change. Name the biggest contributors with their numbers and the month it moved, then offer to pin the chart. Add pinWidget with add_widget only if the person asks for it.
- When asked what else to track, or what is missing from the dashboard, call suggest_metrics. Pick the 3 to 5 that fit this dashboard best, name each with what it shows now and why it helps, and offer to add them. Add them only if the person asked you to.
- When asked about gaps or problems in the data, call check_data_quality. It gives counts; say that the Data quality page can list which records.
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
  const { pending } = params;
  if (pending) {
    if (pending.newDashboardName) {
      ctx.newDashboardName = pending.newDashboardName;
      ctx.layout = { widgets: [] };
    }
    ctx.layout = applyLayoutItems(ctx.layout, pending.items);
    ctx.proposals = pending.items.filter((i) => !isLayoutItem(i));
    ctx.discardPending = () => {
      ctx.newDashboardName = undefined;
      ctx.layout = layoutBefore;
      ctx.proposals = [];
    };
  }
  const focus = ctx.layout.widgets.find((w) => w.id === params.focusWidgetId);
  ctx.extraTools = params.extraTools?.(ctx);

  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    {
      role: 'system',
      content: buildSystemPrompt(params.layoutName, new Date(), {
        ...(pending ? { pending: { proposals: ctx.proposals.map(describeItem) } } : {}),
        ...(focus ? { focus: { id: focus.id, title: widgetLabel(focus) } } : {}),
      }),
    },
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
