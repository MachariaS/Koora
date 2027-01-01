// Ask Koora (K5): answers questions about the organisation's data by running
// metrics, never from numbers baked into the prompt. It gets two read-only
// tools, run_metric and find_values, and the dashboard's dates and filters, so
// every answer can say which period it covers.

import type OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { buildTools } from '@koora/agent';
import { getMetricFields, purposeHints, type MetricFieldRegistry } from '@koora/analytics';
import { runToolLoop, type ProviderName, type Redactor, type ToolCallRecord } from '@platform/ai';
import type { FilterValues } from '@/lib/widgets/query';

export const ASK_TOOLS = ['run_metric', 'find_values'] as const;
export const ASK_MAX_STEPS = 4;
export const ASK_MAX_TOKENS_PER_STEP = 600;
/** Ask answers within this, well inside the route's time limit. */
export const ASK_DEADLINE_MS = 45_000;
export const ASK_NO_ANSWER = "Koora couldn't answer that. Try asking another way.";

/** One line per field the AI may use; custom fields by name only, never their values. */
export function describeFieldsCompactly(fields: MetricFieldRegistry): string {
  return Object.entries(fields)
    .filter(([, f]) => !f.restricted)
    .map(([key, f]) => {
      const bits: string[] = [];
      if (f.aggregations.length) bits.push(f.aggregations.join('/'));
      if (f.type === 'date') bits.push('date');
      if (f.groupable) bits.push('group');
      if (f.filterable && f.type !== 'date') bits.push('filter');
      if (f.enumValues && !f.attribute && !f.related) bits.push(`values ${f.enumValues.join('/')}`);
      return `- ${key} (${f.label})${bits.length ? `: ${bits.join(', ')}` : ''}`;
    })
    .join('\n');
}

function describeView(view: FilterValues | undefined): string {
  if (!view) return 'No dashboard period was given: use the last 12 months unless the question names a period.';
  const parts = [`The dashboard shows ${view.from} to ${view.to}.`];
  if (view.departments.length) parts.push(`It is filtered to the departments ${view.departments.join(', ')}.`);
  for (const f of view.filters ?? []) parts.push(`It is filtered to ${f.field} in ${f.values.join(', ')}.`);
  return parts.join(' ');
}

/**
 * The fixed rules come first and the organisation's fields next, so the start
 * of the prompt is the same on every call; today's date and the dashboard view
 * go last.
 */
export function buildAskSystemPrompt(fields: MetricFieldRegistry, today: Date, view?: FilterValues): string {
  const hints = purposeHints(fields);
  return `You are Ask Koora, the assistant in Koora, a people analytics platform. You answer HR leaders' questions about their own organisation's data.

Rules:
- Get every number from run_metric in this conversation. Never guess, estimate or reuse a number from memory.
- For a metric, pass metricConfig: field, aggregation, filters, rateFilters ([] when unused), and for a period dateField with dateWindow.
- People who left: field employee.count, aggregation count, dateField employee.endDate. Hires: the same with employee.startDate. People employed today: employee.headcount, no dateField.
- For "by department" and similar, add groupBy with a groupable field. Before filtering by a text value, call find_values for its exact spelling.
- Use the period the question names: last 30 days is dateWindow last_30, last 90 days last_90, last 12 months last_365, this year this_year. Otherwise use the dashboard's dates: dateWindow custom with dateFrom and dateTo.
- Unless the question says otherwise, add the dashboard's department and field filters to filters.
- Say which period each number covers. Never turn a number for one period into another, e.g. a 90-day rate is not a yearly rate.
- If the data cannot answer the question, say so and name what is missing.
- Answer in two to four plain sentences. Name people only by the tokens you were given, such as [PERSON_1].
- If asked to show something as a chart, also put this on its own line: {"action":"add_widget","widgetType":"<type>","config":{}}
  Types: kpi-headcount, kpi-attrition, kpi-hires, kpi-time-to-fill, kpi-offer-acceptance, chart-headcount-trend, chart-department-breakdown, chart-pipeline-funnel, chart-hires-vs-attrition, chart-headcount-bridge, chart-hires-attrition-rate, chart-retention-cohorts

Fields:
${describeFieldsCompactly(fields)}
${hints ? `\n${hints}\n- Ratings and pay of small groups are hidden. When a result has notes, say what is hidden; never call a hidden number zero or missing.\n` : ''}
Today is ${today.toISOString().slice(0, 10)}. ${describeView(view)}`;
}

/** The two read-only agent tools, scoped to one organisation. */
export function askTools(organisationId: string) {
  const wanted: readonly string[] = ASK_TOOLS;
  return buildTools({
    organisationId,
    layout: { widgets: [] },
    proposals: [],
    orgMetrics: [],
    memberEmails: [],
    nextId: () => 'ask',
  }).filter((t) => wanted.includes(t.name));
}

/** Shared with the agent and Build a metric; kept here for existing callers. */
export { busyMessage } from '@platform/ai';

export interface AskParams {
  organisationId: string;
  question: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  view?: FilterValues;
  client: OpenAI;
  model: string;
  provider: ProviderName;
  redactor: Redactor;
  onToolCall?: (record: ToolCallRecord) => void;
}

export interface AskResult {
  message: string;
  calls: ToolCallRecord[];
  steps: number;
  tokensUsed: number;
}

/** Runs one question through the tool loop. AI errors are thrown for the caller to word. */
export async function askKoora(params: AskParams): Promise<AskResult> {
  const fields = await getMetricFields(params.organisationId);
  const { redactor } = params;
  const messages: ChatCompletionMessageParam[] = redactor.redactMessages([
    { role: 'system', content: buildAskSystemPrompt(fields, new Date(), params.view) },
    ...params.history.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) })),
    { role: 'user', content: params.question },
  ]);

  const result = await runToolLoop({
    client: params.client,
    model: params.model,
    provider: params.provider,
    messages,
    tools: askTools(params.organisationId),
    maxSteps: ASK_MAX_STEPS,
    maxTokensPerStep: ASK_MAX_TOKENS_PER_STEP,
    transformArgs: (json) => redactor.restore(json),
    transformResult: (json) => redactor.redact(json),
    onToolCall: params.onToolCall,
    source: 'ask',
    deadline: Date.now() + ASK_DEADLINE_MS,
  });

  const message = redactor.restore(result.message).trim();
  if (!message) console.warn('[ask] no answer', { steps: result.steps, stopReason: result.stopReason, tools: result.calls.map((c) => c.name) });
  return { message: message || ASK_NO_ANSWER, calls: result.calls, steps: result.steps, tokensUsed: result.tokensUsed };
}
