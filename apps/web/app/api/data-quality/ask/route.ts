import { NextRequest, NextResponse } from 'next/server';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { AIAuthError, AIRateLimitError, getAIClient, logPrompt, parseAIError } from '@platform/ai';
import {
  MEMBER_ACCESS,
  RecordQueryError,
  findRecords,
  getMetricFields,
  isKnownModel,
  modelLabelFor,
  recordFields,
  recordQuerySchema,
  visibleFields,
  type MetricFieldRegistry,
} from '@koora/analytics';
import { createOrgRedactor } from '@/lib/ai/privacy';
import { requireManager } from '@/lib/agent/session';
import { dataQuestionSchema, parseBody } from '@/lib/validation';

/** Dataset and field names only: no record, and no value found in one, goes to the AI. */
function systemPrompt(fields: MetricFieldRegistry): string {
  const models = [...new Set(Object.values(fields).map((f) => f.model))].filter((m) => isKnownModel(m, fields));
  const datasets = models.map((m) => {
    const lines = Object.entries(recordFields(m, fields)).map(([key, f]) => {
      const values = f.attribute ? undefined : f.enumValues;
      return `- ${key} (${f.label}): ${f.type === 'number' || f.type === 'date' ? f.type : 'text'}${values ? `, one of ${values.join(', ')}` : ''}`;
    });
    return `Dataset "${m}" (${modelLabelFor(m, fields)}):\n${lines.join('\n')}`;
  });
  return `You turn a question about the records in Koora, a people analytics platform, into a query. Koora runs the query and shows the records; you never see them.

Today is ${new Date().toISOString().slice(0, 10)}.

Respond with ONLY a JSON object:
{"entity": dataset key, "match": "all" or "any", "conditions": [{"field": field key, "operator": operator, "value": value}], "duplicatesOf": field key or null}

Operators: is_null (empty or missing), is_not_null (filled in), equals, not_equals, in, not_in (value is a list), contains (text only), greater_than, less_than, between (value is a list of two). Dates are YYYY-MM-DD. is_null and is_not_null take no value.
duplicatesOf keeps records that share that field's value with another record.

${datasets.join('\n\n')}

Rules:
- Use only the datasets, fields and operators above. A hire date is a start date.
- "match" is "any" when one of several gaps is enough, e.g. "missing an email or a location".
- Only add conditions the question asks for.
- Text like [PERSON_1] stands for a real value: pass it through unchanged.
- If the question is not about finding records, or needs a field that is not listed, respond with {"problem": string}, one plain sentence saying why.`;
}

/**
 * Answers a question such as "Which records are missing hire dates?" (D3.4).
 * The AI writes the query from field names; the records go only to the Owner or
 * Admin who asked.
 */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, dataQuestionSchema);
  if ('error' in parsed) return parsed.error;

  const [redactor, all] = await Promise.all([createOrgRedactor(user.organisationId), getMetricFields(user.organisationId)]);
  // Restricted fields are never described to the AI, and so cannot be asked about here.
  const fields = visibleFields(all, MEMBER_ACCESS);
  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt(fields) },
    { role: 'user', content: redactor.redact(parsed.data.question) },
  ];
  let provider: ReturnType<typeof getAIClient>['provider'] | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string;
    try {
      const ai = getAIClient({ containsCustomerData: true });
      provider = ai.provider;
      logPrompt('data-quality.ask', provider.name, messages);
      const completion = await ai.client.chat.completions.create({ model: provider.defaultModel, max_tokens: 500, messages });
      raw = completion.choices[0]?.message?.content?.trim() ?? '';
    } catch (err) {
      const failure = parseAIError(err, provider?.name ?? 'groq');
      if (failure instanceof AIRateLimitError) return NextResponse.json({ error: 'AI is busy, try again in a moment.' }, { status: 429 });
      if (failure instanceof AIAuthError) return NextResponse.json({ error: 'AI provider is not configured correctly.' }, { status: 500 });
      return NextResponse.json({ error: 'AI request failed.' }, { status: 502 });
    }

    let reply: unknown = null;
    try {
      reply = JSON.parse(redactor.restore(raw.match(/\{[\s\S]*\}/)?.[0] ?? 'null'));
    } catch {
      // Sent back below like any other query that does not check.
    }
    const problem = (reply as { problem?: unknown } | null)?.problem;
    if (typeof problem === 'string' && problem.trim()) return NextResponse.json({ error: problem.trim().slice(0, 300) }, { status: 422 });

    let reason = 'the reply was not the JSON object asked for';
    const query = recordQuerySchema.safeParse(reply);
    if (query.success) {
      try {
        return NextResponse.json({ result: await findRecords(user.organisationId, query.data, fields) });
      } catch (err) {
        if (!(err instanceof RecordQueryError)) throw err;
        reason = err.message;
      }
    }
    messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `That does not work: ${redactor.redact(reason)} Send a corrected JSON object.` });
  }
  return NextResponse.json({ error: "Koora couldn't turn that into a search. Try naming the field, such as “Who has no start date?”" }, { status: 422 });
}
