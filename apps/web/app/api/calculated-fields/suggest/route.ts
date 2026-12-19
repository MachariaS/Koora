import { NextRequest, NextResponse } from 'next/server';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { AIAuthError, AIRateLimitError, getAIClient, logPrompt, parseAIError } from '@platform/ai';
import {
  CalculatedFieldError,
  FORMULA_FUNCTIONS,
  checkFormula,
  formulaFields,
  getMetricFields,
  isKnownModel,
  modelLabelFor,
  readableFormula,
  visibleFields,
  type MetricFieldRegistry,
  type MetricModel,
} from '@koora/analytics';
import { createOrgRedactor } from '@/lib/ai/privacy';
import { requireManager } from '@/lib/agent/session';
import { formulaSuggestSchema, parseBody } from '@/lib/validation';

/** Field names and types only: no record, and no value found in one, goes to the AI. */
function systemPrompt(entity: MetricModel, fields: MetricFieldRegistry): string {
  const lines = formulaFields(entity, fields).map((f) => {
    const values = fields[f.key]!.attribute ? undefined : fields[f.key]!.enumValues;
    return `- [${f.key}] ${f.label}: ${f.type === 'number' || f.type === 'date' ? f.type : 'text'}${values ? `, one of ${values.join(', ')}` : ''}`;
  });
  return `You write formulas for calculated fields in Koora, a people analytics platform. A formula works out one value for one record of the dataset "${modelLabelFor(entity, fields)}".

Respond with ONLY a JSON object: {"label": string, "formula": string}. "label" is a short name for the field. If it cannot be done with the fields and functions below, respond with {"problem": string}, one plain sentence saying what is missing.

Fields, written in a formula exactly as shown in square brackets:
${lines.join('\n')}

Functions:
${FORMULA_FUNCTIONS.map((f) => `- ${f.use}: ${f.does}`).join('\n')}

Operators: + - * / for numbers, & to join text, = != < <= > >= to compare, and, or, not, ( ). Text goes in "double quotes". yes, no and blank are words.

Rules:
- Dates cannot be added or subtracted: use days_between, months_between or years_between.
- An empty value makes the result empty. Use if_blank for a fallback, e.g. months_between([start], if_blank([end], today())).
- Every result of one if() must be the same kind of value.
- A formula sees one record only: no totals, averages, ranks or other records.
- Use only the fields, functions and operators listed.`;
}

/** Turns a description into a formula for the person to check, edit and save. Nothing is saved here. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, formulaSuggestSchema);
  if ('error' in parsed) return parsed.error;
  const { entity, prompt } = parsed.data;

  const [redactor, all] = await Promise.all([createOrgRedactor(user.organisationId), getMetricFields(user.organisationId)]);
  // Restricted fields are never described to the AI; a formula can still name them by hand.
  const fields = visibleFields(all, { restricted: false });
  if (!isKnownModel(entity, all)) return NextResponse.json({ error: 'That dataset does not exist.' }, { status: 404 });

  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt(entity, fields) },
    { role: 'user', content: redactor.redact(prompt) },
  ];
  let problem = "AI couldn't turn that into a formula. Try rephrasing.";
  let provider: ReturnType<typeof getAIClient>['provider'] | undefined;
  try {
    const ai = getAIClient({ containsCustomerData: true });
    provider = ai.provider;
    // A formula that does not check is sent back once, with the reason.
    for (let attempt = 0; attempt < 2; attempt++) {
      logPrompt('calculated-fields.suggest', provider.name, messages);
      const completion = await ai.client.chat.completions.create({ model: provider.defaultModel, max_tokens: 500, messages });
      const raw = completion.choices[0]?.message?.content?.trim() ?? '';
      let reply: { label?: unknown; formula?: unknown; problem?: unknown } = {};
      try {
        reply = JSON.parse(redactor.restore(raw.match(/\{[\s\S]*\}/)?.[0] ?? '{}'));
      } catch {
        // Treated like any other formula that does not check.
      }
      if (typeof reply.problem === 'string' && reply.problem.trim()) {
        return NextResponse.json({ error: reply.problem.trim().slice(0, 300) }, { status: 422 });
      }
      let reason = 'the reply was not the JSON object asked for';
      if (typeof reply.formula === 'string') {
        try {
          const compiled = checkFormula(entity, reply.formula, fields);
          return NextResponse.json({
            formula: readableFormula(compiled.stored, entity, all),
            ...(typeof reply.label === 'string' && reply.label.trim() ? { label: reply.label.trim().slice(0, 80) } : {}),
          });
        } catch (err) {
          if (!(err instanceof CalculatedFieldError)) throw err;
          reason = err.message;
          problem = `AI wrote a formula that does not work: ${err.message} Try rephrasing.`;
        }
      }
      messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `That does not work: ${redactor.redact(reason)} Send a corrected JSON object.` });
    }
  } catch (err) {
    const failure = parseAIError(err, provider?.name ?? 'groq');
    if (failure instanceof AIRateLimitError) return NextResponse.json({ error: 'AI is busy, try again in a moment.' }, { status: 429 });
    if (failure instanceof AIAuthError) return NextResponse.json({ error: 'AI provider is not configured correctly.' }, { status: 500 });
    return NextResponse.json({ error: 'AI request failed.' }, { status: 502 });
  }
  return NextResponse.json({ error: problem }, { status: 502 });
}
