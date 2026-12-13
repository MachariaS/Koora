// Asks the AI to name a custom dataset and pick its time column and grain
// (F3.2). The model sees column names and redacted samples only; any answer it
// gives is checked against the file's real columns before it is used.

import { callWithFallback, createRedactor, getModel, redactSampleValues, withRetry } from '@platform/ai';

const SYSTEM_PROMPT = `You help set up a dataset in an analytics tool from an uploaded spreadsheet of non-person data, such as clinic visits by month, sales by region or payroll totals.

You get the file name and, for each column, its name, a proposed type and up to three sample values.
Personal details in samples are replaced with tokens such as [PERSON_1] or [EMAIL_1].

Return ONLY a JSON object, no markdown:
{"name":"...","description":"...","timeColumn":"<exact column name or null>","grain":"day|week|month|quarter|year","columns":[{"sourceField":"<exact column name>","label":"...","type":"string|number|date|enum"}]}

Rules:
- name: short, sentence case, says what one row counts (e.g. "Clinic visits"). At most 60 characters.
- description: one sentence on what the dataset holds. At most 160 characters.
- timeColumn: the column that says when each row happened (a date, month or period), or null if there is none.
- grain: how far apart the time column's values are.
- columns: a sentence-case label for each column, and its type. "enum" is text with a small set of repeated values (e.g. clinic, region). Counts and amounts are "number".`;

export interface DatasetAdvice {
  name?: string;
  description?: string;
  timeColumn?: string | null;
  grain?: string;
  columns?: Array<{ sourceField: string; label?: string; type?: string }>;
}

function parse(text: string): DatasetAdvice | null {
  try {
    const cleaned = text.replace(/^```[a-z]*\n?/im, '').replace(/\n?```$/im, '').trim();
    const parsed = JSON.parse(cleaned) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as DatasetAdvice) : null;
  } catch {
    return null;
  }
}

/** The AI's suggestions, or null when the call or its answer fails. */
export async function adviseDataset(params: {
  organisationId: string;
  fileName: string;
  columns: Array<{ name: string; type: string; sampleValues: string[] }>;
}): Promise<DatasetAdvice | null> {
  if (params.columns.length === 0) return null;
  const redactor = createRedactor();
  const message = JSON.stringify({
    fileName: params.fileName,
    columns: params.columns.slice(0, 60).map((c) => ({
      name: c.name,
      type: c.type,
      samples: redactSampleValues(redactor, c.name, c.sampleValues.slice(0, 3)),
    })),
  });
  try {
    const text = await withRetry(
      () =>
        callWithFallback({
          messages: [{ role: 'user', content: message }],
          model: getModel('fast'),
          maxTokens: 2048,
          systemPrompt: SYSTEM_PROMPT,
          containsCustomerData: true,
          source: 'datasetAdvisor',
        }),
      { maxAttempts: 2 },
    );
    const advice = parse(text);
    if (!advice) console.warn(`[datasetAdvisor] org=${params.organisationId} answer was not JSON`);
    return advice;
  } catch (err) {
    console.warn(`[datasetAdvisor] org=${params.organisationId} AI call failed:`, err instanceof Error ? err.message : err);
    return null;
  }
}
