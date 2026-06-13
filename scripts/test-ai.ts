/**
 * Smoke test for the @platform/ai layer.
 *
 * Usage:
 *   AI_PROVIDER=groq   GROQ_API_KEY=<key>   pnpm test:ai
 *   AI_PROVIDER=gemini GEMINI_API_KEY=<key> pnpm test:ai
 *   AI_PROVIDER=ollama                       pnpm test:ai  (requires `ollama serve`)
 */

import { callWithFallback, getAIClient, getModel } from '../packages/ai/src/index.js';

const FAKE_SOURCE_COLUMNS = [
  { name: 'hire_date', sampleValues: ['2023-01-15', '2023-03-10', '2022-11-01'] },
  { name: 'emp_name', sampleValues: ['Alice Smith', 'Bob Jones', 'Carol White'] },
  { name: 'dept', sampleValues: ['Engineering', 'Sales', 'HR'] },
  { name: 'job_lvl', sampleValues: ['L3', 'Senior', 'IC2'] },
  { name: 'term_dt', sampleValues: ['2024-06-01', '', '2023-12-15'] },
];

const CANONICAL_FIELDS = [
  'fullName', 'email', 'department', 'jobTitle', 'level', 'employmentType',
  'status', 'startDate', 'endDate', 'location', 'externalId', 'managerId',
  'salary', 'currency', 'phoneNumber', 'nationality', 'gender', 'dateOfBirth',
  'contractType', 'workingHours',
];

const COLUMN_MAPPER_SYSTEM = `You are a data field mapping assistant for an HR analytics platform.
Map source column names to canonical HR data fields.
Canonical fields: ${CANONICAL_FIELDS.join(', ')}
Return ONLY a valid JSON array — no markdown, no explanation.
Format: [{"sourceField":"...","canonicalField":"...or null","confidence":0.0,"reasoning":"..."}]`;

async function testColumnMapping() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('TEST 1 — Column Mapping');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const model = getModel('fast');
  console.log(`Using model: ${model}`);

  const userContent = JSON.stringify(
    FAKE_SOURCE_COLUMNS.map((c) => ({ sourceField: c.name, samples: c.sampleValues })),
  );

  const start = Date.now();
  const response = await callWithFallback({
    messages: [{ role: 'user', content: userContent }],
    model,
    maxTokens: 1024,
    systemPrompt: COLUMN_MAPPER_SYSTEM,
  });
  const latency = Date.now() - start;

  console.log(`\nResponse (${latency}ms):`);

  try {
    const cleaned = response.replace(/^```[a-z]*\n?/im, '').replace(/\n?```$/im, '').trim();
    const mappings = JSON.parse(cleaned) as Array<{
      sourceField: string;
      canonicalField: string | null;
      confidence: number;
      reasoning: string;
    }>;

    for (const m of mappings) {
      const conf = (m.confidence * 100).toFixed(0);
      const target = m.canonicalField ?? '(no match)';
      console.log(`  ${m.sourceField.padEnd(15)} → ${target.padEnd(18)} [${conf}%]  ${m.reasoning}`);
    }
  } catch {
    console.log('Raw response (parse failed):', response);
  }
}

async function testCopilotQuestion() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('TEST 2 — Copilot Chat Question');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  const fakeMetrics = JSON.stringify({
    headcount: 342,
    newHiresLast90Days: 28,
    attritionRatePct: '4.2',
    avgDaysToFill: 31,
    offerAcceptanceRatePct: '87.5',
    topDepartments: 'Engineering: 120, Sales: 85, Operations: 60, HR: 35, Finance: 42',
    hiringPipeline: 'Applied: 320, Screening: 85, Interview: 42, Offer: 12',
  });

  const systemPrompt = `You are an AI copilot for Koora, a people analytics platform.
Current organisation metrics: ${fakeMetrics}
Keep answers concise — 2-4 sentences.`;

  const question = 'What is the current headcount and how does it compare to hiring activity?';
  console.log(`\nQuestion: "${question}"`);

  const start = Date.now();
  const response = await callWithFallback({
    messages: [{ role: 'user', content: question }],
    maxTokens: 300,
    systemPrompt,
  });
  const latency = Date.now() - start;

  console.log(`\nResponse (${latency}ms):\n${response}`);
}

async function main() {
  const { provider } = getAIClient();
  console.log(`\n🤖 Testing AI layer with provider: ${provider.name.toUpperCase()}`);
  console.log(`   Base URL: ${provider.baseURL}`);
  console.log(`   Default model: ${provider.defaultModel}`);

  try {
    await testColumnMapping();
    await testCopilotQuestion();
    console.log('\n✅ All tests passed\n');
  } catch (err) {
    console.error('\n❌ Test failed:', err);
    process.exit(1);
  }
}

main();
