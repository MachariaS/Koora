import { executeMetric, getMetricFields, metricConfigSchema, modelLabelFor, purposeHints, type MetricConfig, type MetricFieldRegistry, type MetricResult } from '@koora/analytics';
import { getAIClient, logPrompt, type ProviderName } from '@platform/ai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { createOrgRedactor } from '@/lib/ai/privacy';

export type SuggestResult =
  | { ok: true; metricConfig: MetricConfig; title?: string; preview: MetricResult }
  | { ok: false; error: string }
  | { ok: false; aiError: unknown; provider: ProviderName };

export function buildSuggestSystemPrompt(fields: MetricFieldRegistry): string {
  // Custom fields (F3.1) are listed by name only: their imported values never go to the AI.
  const fieldsDescription = Object.entries(fields)
    .filter(([, field]) => !field.restricted)
    .map(([key, field]) => {
      const bits = [`${key} — ${field.label} (${modelLabelFor(field.model, fields)})`];
      if (field.aggregations.length) bits.push(`aggregations: ${field.aggregations.join(', ')}`);
      if (field.groupable) bits.push('groupable');
      else if (field.type === 'date') bits.push('date, groupable with dateLevel');
      if (field.dimension) bits.push(`shared dimension: ${field.dimension}`);
      if (field.filterable) bits.push('filterable');
      if (field.enumValues && !field.attribute && !field.related) bits.push(`values: ${field.enumValues.join(', ')}`);
      return `- ${bits.join('; ')}`;
    })
    .join('\n');

  const hints = purposeHints(fields);

  return `You are a metric-configuration assistant for Koora, a people analytics platform.

A user will describe, in plain English, a number they want to see on their dashboard.
Respond with ONLY a single JSON object — no markdown, no commentary, no code fences — matching this shape:

{
  "title": string,
  "field": string,
  "aggregation": "count" | "sum" | "average" | "min" | "max" | "rate" | "distinct_count" | "ratio",
  "filters": [{ "field": string, "operator": "equals" | "not_equals" | "in" | "not_in" | "contains" | "greater_than" | "less_than" | "between" | "is_null" | "is_not_null", "value"?: string | number | (string | number)[] }],
  "rateFilters": [ /* same shape as filters — ONLY used when aggregation is "rate", to define the numerator */ ],
  "groupBy"?: string,
  "splitBy"?: string,
  "dateLevel"?: "day" | "week" | "month" | "quarter" | "year",
  "dimension"?: "department" | "location" | "month" | "employee" | "manager",
  "dateField"?: string,
  "dateWindow"?: "last_7" | "last_30" | "last_90" | "last_365" | "this_year" | "all_time",
  // ONLY when aggregation is "ratio": the top is "field" + "filters" aggregated by "measure"; the bottom is "denominator".
  "measure"?: "count" | "sum" | "average" | "min" | "max" | "distinct_count",
  "denominator"?: { "field": string, "aggregation": "count" | "sum" | "average" | "min" | "max" | "distinct_count", "filters": [ /* same shape as filters, on the denominator's model */ ], "dateField"?: string },
  "percent"?: boolean
}

Available fields (key — label (model); notes):
${fieldsDescription}
${hints ? `\n${hints}\n` : ''}
Rules:
- "field", every "filters[].field", every "rateFilters[].field", "groupBy", "splitBy" and "dateField" must be one of the keys listed above.
- "filters", "rateFilters", "groupBy", "splitBy" and "dateField" must belong to the SAME model as "field".
- Only use "rate" with "rateFilters" to express a percentage of one dataset (e.g. "% of offers accepted"). Never compute percentages manually.
- Use "ratio" to divide one number by another, including across datasets (e.g. "applications per open role"). Its "denominator" filters and dateField belong to the denominator field's model. For a rate over a period such as yearly attrition, window the top with "dateField"/"dateWindow" and leave the denominator's dateField out; set "percent": true.
- For how many people work here, use "employee.headcount" with "count": everyone who has started and not left, people on leave included. Use "employee.count" to count employee records, e.g. hires or leavers in a period.
- "distinct_count" counts different values of a groupable field (e.g. "how many departments").
- "dimension" breaks down by a shared dimension instead of "groupBy" (never both): each model groups by its own field marked "shared dimension". Use it to break down a ratio across two datasets, e.g. visits per clinician by location; both models need a field with that dimension.
- "splitBy" is a second breakdown (e.g. "headcount by department and level"); use it only together with "groupBy" or "dimension", with a different field.
- "groupBy" or "splitBy" (not both) may be a date field when "dateLevel" is set, e.g. "hires by month and department": "groupBy" the start date, "dateLevel" "month", "splitBy" the department.
- A ratio across two datasets cannot have "groupBy"; use "dimension" if both have one.
- For fields with listed "values", filter values must match one of those values exactly.
- To count records that match a condition, count the dataset's count field (e.g. "employee.count", or "employee.headcount" for people working here now) and put the condition in "filters". Never "count" a text field such as an employment type or a status.
- Always include "filters" and "rateFilters" as arrays, even if empty.
- If the request is ambiguous, make the most reasonable choice and reflect it in "title".

Example. "Percentage of current employees who are part-time" (fields permitting):
{"title": "Part-time share of headcount", "field": "employee.headcount", "aggregation": "ratio", "measure": "count", "filters": [{"field": "employee.employmentType", "operator": "equals", "value": "PART_TIME"}], "rateFilters": [], "denominator": {"field": "employee.headcount", "aggregation": "count", "filters": []}, "percent": true}`;
}

/** What people see when no usable metric came back; the reason goes to the logs. */
export const SUGGEST_FAILED = "Koora couldn't build that. Try describing it another way.";

/** Room for a ratio with filters on both sides, which 400 tokens could cut off. */
const SUGGEST_MAX_TOKENS = 1200;

/**
 * Drops null values at every level. Models write `null` for fields they leave
 * out, and the metric schema treats a field as either present or missing.
 */
export function stripNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((item) => item !== null).map(stripNulls);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== null)
        .map(([key, item]) => [key, stripNulls(item)]),
    );
  }
  return value;
}

type Parsed = { ok: true; config: MetricConfig; title?: string } | { ok: false; problem: string };

/** Reads the model's reply as a metric config, or says what is wrong with it. */
export function parseSuggestion(raw: string): Parsed {
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return { ok: false, problem: 'The reply had no JSON object.' };
  let candidate: unknown;
  try {
    candidate = JSON.parse(jsonMatch[0]);
  } catch {
    return { ok: false, problem: 'The reply was not valid JSON.' };
  }
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return { ok: false, problem: 'The reply was not a JSON object.' };
  }
  const { title, ...configCandidate } = stripNulls(candidate) as Record<string, unknown>;
  const validated = metricConfigSchema.safeParse(configCandidate);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    return { ok: false, problem: `${issue?.path.join('.') || 'config'}: ${issue?.message}` };
  }
  return { ok: true, config: validated.data, title: typeof title === 'string' && title.trim() ? title.trim() : undefined };
}

/**
 * Turns a plain-English description into a metric config and a preview of its
 * value. When the first answer cannot be used, the model is told why and asked
 * once more.
 */
export async function suggestMetric(organisationId: string, prompt: string): Promise<SuggestResult> {
  // F1.5: the prompt is free text and may name people; the model sees tokens only.
  const [redactor, fields] = await Promise.all([createOrgRedactor(organisationId), getMetricFields(organisationId)]);
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: buildSuggestSystemPrompt(fields) },
    { role: 'user', content: redactor.redact(prompt) },
  ];

  let problem = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    let raw: string;
    let provider: ReturnType<typeof getAIClient>['provider'] | undefined;
    try {
      const ai = getAIClient({ containsCustomerData: true });
      provider = ai.provider;
      logPrompt('insights.suggest', provider.name, messages);
      const completion = await ai.client.chat.completions.create({
        model: provider.defaultModel,
        max_tokens: SUGGEST_MAX_TOKENS,
        response_format: { type: 'json_object' },
        messages,
      });
      raw = completion.choices[0]?.message?.content?.trim() ?? '';
    } catch (err) {
      return { ok: false, aiError: err, provider: provider?.name ?? 'groq' };
    }

    const parsed = parseSuggestion(redactor.restore(raw));
    if (parsed.ok) {
      const preview = await executeMetric(organisationId, parsed.config, fields);
      if (!preview.error) return { ok: true, metricConfig: parsed.config, title: parsed.title, preview };
      problem = preview.error;
    } else {
      problem = parsed.problem;
    }

    console.warn('[insights.suggest] unusable suggestion', { attempt, problem });
    messages.push(
      { role: 'assistant', content: raw },
      {
        role: 'user',
        content: `That could not be used: ${problem} Fix only that, and still answer the original request in full (a percentage stays a percentage). Reply with the corrected JSON object only.`,
      },
    );
  }
  return { ok: false, error: SUGGEST_FAILED };
}
