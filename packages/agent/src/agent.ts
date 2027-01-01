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
import { chooseTools } from './toolChoice';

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
  /** When the run must be over (epoch ms); see runToolLoop (K4). */
  deadline?: number;
}

/** Said when a run ends before the model has written its answer (K4). */
export const STOPPED_EARLY = 'I ran out of time before finishing. The changes made so far are shown; ask again to carry on.';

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

/** Guidance for one tool, sent only with that tool (K4). */
const TOOL_GUIDANCE: Record<string, string> = {
  update_widget:
    '- To edit a custom card ("make it monthly", "only clinical staff", "by county instead"), call update_widget with config.metricChanges holding only what changes. "Monthly" is a date in groupBy with dateLevel month; keep any other breakdown as splitBy. Update the title if it no longer fits. For how a card looks, pass only config.visual. For a target ("time to fill should be 30 days"), pass config.target and say which way is better; never make one up.',
  remove_widget: '- Only remove widgets when asked, or when they duplicate one another.',
  create_dashboard:
    '- A dashboard about a topic gets 5 to 8 widgets: KPI cards first, then charts, then tables. A board pack is a new dashboard of 6 to 8 custom cards for one period: headcount, hires, exits, attrition, open roles and the main breakdowns, as far as the data goes; say what had no data.',
  run_metric: '- Use run_metric to check a number before you talk about it. Its notes say what it covers and what is hidden: pass that on.',
  propose_metric: '- Use propose_metric only when the person asks for a new metric to keep.',
  schedule_report: '- Use schedule_report only when asked to send something by email.',
  explain_change:
    '- When asked why a number changed, call explain_change. Name the biggest contributors with their numbers and the month it moved, then offer to pin the chart; add its pinWidget with add_widget only if asked.',
  suggest_metrics:
    '- When asked what else to track, call suggest_metrics. Pick the 3 to 5 that fit this dashboard best, say what each shows now and why it helps, and offer to add them.',
  check_data_quality: '- For gaps or problems in the data, call check_data_quality. It gives counts; the Data quality page lists the records.',
  audit_dashboard: '- To improve, tidy or check the dashboard, call audit_dashboard and make the fixes that help. Say what you fixed and what you left alone.',
};

/**
 * The fixed rules come first, then guidance for the tools this request has,
 * and the details of this request (date, dashboard, carried-over changes) last,
 * so the start of the prompt is the same from call to call and can be cached.
 */
export function buildSystemPrompt(
  layoutName: string | undefined,
  today: Date,
  context: PromptContext = {},
  tools: Iterable<string> = Object.keys(TOOL_GUIDANCE),
): string {
  const { pending, focus } = context;
  const names = new Set(tools);
  const guidance = Object.entries(TOOL_GUIDANCE)
    .filter(([name]) => names.has(name))
    .map(([, text]) => text);
  const situation = [
    pending &&
      `Your last changes are shown as a preview and not applied yet. get_dashboard already includes them, so keep working from there and do not add them again. ${
        pending.proposals.length ? `Also waiting for review: ${pending.proposals.join('; ')}. ` : ''
      }If the person wants to start over, call discard_pending_changes.`,
    focus && `The request is about the widget ${JSON.stringify(focus.title)} (id ${focus.id}) unless it clearly says otherwise. Change that one; add another card only if its metric is fixed.`,
  ].filter(Boolean);
  return `You are Koora's dashboard agent. Koora is a people analytics platform for HR leaders. You work only through tools; your changes are shown to the person as a preview, so make them with the tools instead of describing them.

How to work:
- Call get_dashboard first when the request touches the current dashboard. Call list_metrics for widget types and presets, and describe_fields before writing a metricConfig.
- Prefer built-in widget types; use a custom-card for anything they do not cover. A built-in widget's metric is fixed: if it cannot show what was asked, add a custom-card that does and say so.
- Periods: on a built-in widget, last 30 days is dateRange "30d", last 90 days or this quarter "90d", last year "12m". On a custom card set metricConfig.dateField and dateWindow (last_30, last_90, last_365) with ignoreFilters true, or the dashboard's dates replace them. A named period such as Q4 or March is dateWindow "custom" with dateFrom and dateTo: calendar quarters, the latest one that has started. Say which dates you used.
- People who left: count employee.count with dateField employee.endDate. Hires: employee.startDate.
- A chart by two things ("exits by cadre and county as a stacked bar") is a custom-card with groupBy, splitBy and visual.chart.
- Before filtering by a text value, call find_values for its exact spelling. If nothing fits, say which values exist.
- To divide one number by another (per head, a rate such as yearly attrition), use aggregation "ratio" with measure and denominator, and percent: true for a percentage. Use "distinct_count" to count different values.
- Add each widget once: a tool call that succeeded is done, so do not repeat it.
- Never invent a number. Ids such as [PERSON_1] or [EMAIL_1] stand for real values; pass them through unchanged.
${guidance.length ? `${guidance.join('\n')}\n` : ''}
When you are done, reply in two to four plain sentences saying what you changed and why. Do not output JSON.

Today is ${today.toISOString().slice(0, 10)}. You are editing the dashboard "${layoutName ?? 'My Dashboard'}".${situation.length ? `\n${situation.join('\n')}` : ''}`;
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

  // Only the tools this request needs, plus any a later feature added (K4).
  const lastReply = [...(params.history ?? [])].reverse().find((m) => m.role === 'assistant')?.content;
  const chosen = chooseTools({ prompt: params.prompt, lastReply, focus: Boolean(focus), pending: Boolean(pending) });
  const extraNames = new Set((ctx.extraTools ?? []).map((t) => t.name));
  const tools = buildTools(ctx).filter((t) => chosen.has(t.name) || extraNames.has(t.name));

  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    {
      role: 'system',
      content: buildSystemPrompt(
        params.layoutName,
        new Date(),
        {
          ...(pending ? { pending: { proposals: ctx.proposals.map(describeItem) } } : {}),
          ...(focus ? { focus: { id: focus.id, title: widgetLabel(focus) } } : {}),
        },
        tools.map((t) => t.name),
      ),
    },
    ...(params.history ?? []).slice(-10).map((m) => ({ role: m.role, content: m.content.slice(0, 4000) })),
    { role: 'user', content: params.prompt },
  ]);

  const result = await runToolLoop({
    client: params.client,
    model: params.model,
    provider: params.provider,
    messages,
    tools,
    maxSteps: params.maxSteps ?? DEFAULT_MAX_STEPS,
    tokenBudget: params.tokenBudget ?? DEFAULT_TOKEN_BUDGET,
    transformArgs: (json) => redactor.restore(json),
    transformResult: (json) => redactor.redact(json),
    onToolCall: params.onToolCall,
    source: params.source ?? 'agent',
    deadline: params.deadline,
  });

  const layoutAfter = ctx.layout;
  const baseline = ctx.newDashboardName ? { widgets: [] } : layoutBefore;
  const items: ChangeItem[] = [...diffLayouts(baseline, layoutAfter), ...ctx.proposals];

  return {
    message: redactor.restore(result.message).trim() || (result.stopReason === 'done' ? '' : STOPPED_EARLY),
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
