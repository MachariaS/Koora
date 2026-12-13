import {
  callWithFallback,
  withRetry,
  getModel,
  createRedactor,
  redactSampleValues,
} from '@platform/ai';

const CANONICAL_FIELDS: Record<string, string> = {
  fullName: 'The employee full name (first + last)',
  email: 'Work email address',
  department: 'Team or department the employee belongs to',
  jobTitle: 'Role title or job position',
  level: 'Seniority level or grade (e.g. L3, Senior, IC4)',
  employmentType: 'Full-time, part-time, contractor, etc.',
  status: 'Active, terminated, on leave, etc.',
  startDate: 'Date the employee started / hire date',
  endDate: 'Date the employee left / termination date',
  location: 'Office location or city',
  externalId: 'Unique employee ID from source system',
  managerId: 'ID or reference of the employee\'s manager',
};

const CANONICAL_LIST = Object.entries(CANONICAL_FIELDS)
  .map(([f, desc]) => `- ${f}: ${desc}`)
  .join('\n');

const SYSTEM_PROMPT = `You are a data field mapping assistant for an HR analytics platform.
Your task is to map source CSV/XLSX column names to canonical HR data fields.

Canonical fields available:
${CANONICAL_LIST}

Rules:
- Use sample values to infer meaning when the column name is ambiguous
- Personal details in samples are replaced with tokens: [PERSON_n] is a person's name, [EMAIL_n] an email address, [PHONE_n] a phone number, [ID_n] a record ID
- Set canonicalField to null if there is no reasonable match among the canonical fields above
- Set confidence between 0.0 (no match) and 1.0 (exact match)
- When canonicalField is null, the column is kept as a custom field: give customLabel (a short sentence-case label, e.g. "Cost centre") and customType, one of "string", "number", "date" or "enum" (text with a small set of repeated values)
- Set sensitive to "health", "religion" or "biometric" when the column holds that kind of data (e.g. medical conditions, faith, fingerprints); otherwise null
- reasoning must be a single concise sentence
- Return ONLY a valid JSON array — no markdown fences, no explanation

Response format:
[{"sourceField":"...","canonicalField":"...or null","confidence":0.0,"customLabel":"...or null","customType":"string","sensitive":null,"reasoning":"..."}]`;

interface SourceColumn {
  name: string;
  sampleValues: string[];
}

export interface MappingResult {
  sourceField: string;
  canonicalField: string | null;
  confidence: number;
  reasoning: string;
  /** Proposed label and type when the column is kept as a custom field (F3.1). */
  customLabel?: string | null;
  customType?: string | null;
  /** health, religion or biometric when the model thinks the column holds that data. */
  sensitive?: string | null;
}

function safeParseJSON(text: string): MappingResult[] | null {
  try {
    const cleaned = text
      .replace(/^```[a-z]*\n?/im, '')
      .replace(/\n?```$/im, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return null;
    return parsed as MappingResult[];
  } catch {
    return null;
  }
}

function zeroConfidenceResults(columns: SourceColumn[]): MappingResult[] {
  return columns.map((col) => ({
    sourceField: col.name,
    canonicalField: null,
    confidence: 0,
    reasoning: 'AI mapping failed; manual review required',
  }));
}

async function mapBatch(
  batch: SourceColumn[],
  organisationId: string,
): Promise<MappingResult[]> {
  const model = getModel('fast');

  // F1.5: sample values can be real names and emails; the model only sees tokens.
  const redactor = createRedactor();
  const userMessage = JSON.stringify(
    batch.map((col) => ({
      sourceField: col.name,
      samples: redactSampleValues(redactor, col.name, col.sampleValues.slice(0, 3)),
    })),
  );

  const start = Date.now();
  let responseText: string;

  try {
    responseText = await withRetry(
      () =>
        callWithFallback({
          messages: [{ role: 'user', content: userMessage }],
          model,
          maxTokens: 2048,
          systemPrompt: SYSTEM_PROMPT,
          containsCustomerData: true,
          source: 'columnMapper',
        }),
      { maxAttempts: 2 },
    );
  } catch (err) {
    console.warn(`[columnMapper] org=${organisationId} batch AI call failed:`, err);
    return zeroConfidenceResults(batch);
  }

  const latencyMs = Date.now() - start;
  const parsed = safeParseJSON(responseText);

  if (!parsed) {
    console.warn(`[columnMapper] org=${organisationId} JSON parse failed, raw:`, responseText.slice(0, 200));
    return zeroConfidenceResults(batch);
  }

  const mapped = parsed.filter((r) => r.canonicalField !== null).length;
  console.log(
    `[columnMapper] org=${organisationId} model=${model} columns=${batch.length} mapped=${mapped} latency=${latencyMs}ms`,
  );

  return parsed.map((r) => ({
    ...r,
    // A label that echoes a redaction token is dropped; the column name is used instead.
    customLabel:
      typeof r.customLabel === 'string' && r.customLabel.trim() && !/\[[A-Z]+_\d+\]/.test(r.customLabel)
        ? r.customLabel.trim().slice(0, 80)
        : null,
    reasoning: typeof r.reasoning === 'string' ? redactor.restore(r.reasoning) : r.reasoning,
  }));
}

const BATCH_SIZE = 50;

export async function suggestColumnMappings(params: {
  sourceColumns: SourceColumn[];
  organisationId: string;
}): Promise<MappingResult[]> {
  const { sourceColumns, organisationId } = params;

  if (sourceColumns.length === 0) return [];

  const batches: SourceColumn[][] = [];
  for (let i = 0; i < sourceColumns.length; i += BATCH_SIZE) {
    batches.push(sourceColumns.slice(i, i + BATCH_SIZE));
  }

  const results = await Promise.all(
    batches.map((batch) => mapBatch(batch, organisationId)),
  );

  return results.flat();
}
