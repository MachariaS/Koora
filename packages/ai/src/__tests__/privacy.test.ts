import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Mock the OpenAI SDK: one fake client per provider, keyed by base URL ──────

const createByBaseURL = new Map<string, ReturnType<typeof vi.fn>>();

vi.mock('openai', () => ({
  // A plain class, so vi.restoreAllMocks() between tests can't wipe it.
  default: class {
    chat: { completions: { create: ReturnType<typeof vi.fn> } };
    constructor(opts: { baseURL: string }) {
      const create = vi.fn();
      createByBaseURL.set(opts.baseURL, create);
      this.chat = { completions: { create } };
    }
  },
}));

import {
  createRedactor,
  redactSampleValues,
  looksLikePersonName,
  callWithFallback,
  getAIClient,
  clearClientCache,
  PROVIDERS,
  AIRateLimitError,
  AIProviderError,
} from '../index';
import { FIRST_NAMES, LAST_NAMES, CANDIDATE_NAMES } from '../../../db/prisma/seedPeople';

// ── Seed data, built the same way prisma/seed.ts builds it ────────────────────

const seedEmployees = Array.from({ length: 60 }, (_, i) => {
  const firstName = FIRST_NAMES[i % FIRST_NAMES.length]!;
  const lastName = LAST_NAMES[(i * 7) % LAST_NAMES.length]!;
  return {
    externalId: `EMP-${String(i + 1).padStart(4, '0')}`,
    fullName: `${firstName} ${lastName}`,
    email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}.${i + 1}@acme.com`,
  };
});
const seedCandidates = CANDIDATE_NAMES.map((name) => ({
  name,
  email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`,
}));
const seedNames = [...seedEmployees.map((e) => e.fullName), ...seedCandidates.map((c) => c.name)];
const seedEmails = [...seedEmployees.map((e) => e.email), ...seedCandidates.map((c) => c.email), 'owner@acme.com'];

/** Every seed name part and email that must never appear in a logged prompt. */
function findLeaks(text: string): string[] {
  const leaks = new Set<string>();
  for (const email of seedEmails) if (text.toLowerCase().includes(email)) leaks.add(email);
  for (const name of seedNames) {
    for (const part of name.split(' ')) {
      if (new RegExp(`(?<![\\p{L}])${part}(?![\\p{L}])`, 'u').test(text)) leaks.add(part);
    }
  }
  for (const e of seedEmployees) if (text.includes(e.externalId)) leaks.add(e.externalId);
  return [...leaks];
}

// ── redact / restore ──────────────────────────────────────────────────────────

describe('createRedactor()', () => {
  it('swaps names, emails, phones and IDs for tokens and restores them', () => {
    const r = createRedactor({ names: ['Alice Kamau', 'Brian Otieno'] });
    const text =
      'Why did Alice Kamau (alice.kamau.1@acme.com, EMP-0001, +254 712 345 678) leave before Brian Otieno?';
    const redacted = r.redact(text);

    expect(redacted).toBe('Why did [PERSON_1] ([EMAIL_1], [ID_1], [PHONE_1]) leave before [PERSON_2]?');
    expect(r.restore(redacted)).toBe(text);
  });

  it('gives the same person the same token, whatever the case', () => {
    const r = createRedactor({ names: ['Grace Wanjiru'] });
    expect(r.redact('grace wanjiru')).toBe('[PERSON_1]');
    expect(r.redact('GRACE   WANJIRU and Grace Wanjiru')).toBe('[PERSON_1] and [PERSON_1]');
    expect(r.restore('[PERSON_1]')).toBe('Grace Wanjiru');
  });

  it('swaps a lone first or last name only when capitalised', () => {
    const r = createRedactor({ names: ['Mark Otieno'] });
    expect(r.redact('Ask Mark about it')).toBe('Ask [PERSON_1] about it');
    expect(r.redact('mark the date')).toBe('mark the date');
    expect(r.redact('Otieno is on leave')).toBe('[PERSON_2] is on leave');
  });

  it('leaves metrics, dates, levels and departments alone', () => {
    const r = createRedactor({ names: ['Alice Kamau'] });
    const text =
      'Headcount 1250, payroll 125000000, raw: 1234567.89, attrition 12.5%, since 2024-01-15, level L3, Engineering: 40, Q3';
    expect(r.redact(text)).toBe(text);
    expect(r.size).toBe(0);
  });

  it('recognises UUIDs and cuids as IDs', () => {
    const r = createRedactor();
    expect(r.redact('id 3f2b8c1e-4d5a-4b6c-9d7e-8f9a0b1c2d3e and cjld2cjxh0000qzrmn831i7rn')).toBe(
      'id [ID_1] and [ID_2]',
    );
  });

  it('leaves unknown tokens in a reply untouched', () => {
    const r = createRedactor();
    expect(r.restore('See [PERSON_9].')).toBe('See [PERSON_9].');
  });

  it('restores tokens split across streamed chunks', () => {
    const r = createRedactor({ names: ['Faith Mumbi'] });
    r.redact('Faith Mumbi');
    const s = r.streamRestorer();
    const out = [s.push('Talk to [PER'), s.push('SON_'), s.push('1] today. [note'), s.push(']'), s.flush()].join('');
    expect(out).toBe('Talk to Faith Mumbi today. [note]');
  });

  it('redacts string message contents only', () => {
    const r = createRedactor({ names: ['Alice Kamau'] });
    const out = r.redactMessages([
      { role: 'system', content: 'Org metrics' },
      { role: 'user', content: 'Tell me about Alice Kamau' },
    ]);
    expect(out[1]?.content).toBe('Tell me about [PERSON_1]');
  });
});

describe('redactSampleValues()', () => {
  it('swaps every sample of a name column', () => {
    const r = createRedactor();
    expect(redactSampleValues(r, 'emp_name', ['alice kamau', 'Bob Omondi'])).toEqual(['[PERSON_1]', '[PERSON_2]']);
    expect(redactSampleValues(r, 'fullName', ['Carol Njeri'])).toEqual(['[PERSON_3]']);
  });

  it('swaps name-shaped values in an unlabelled column', () => {
    const r = createRedactor();
    expect(redactSampleValues(r, 'col_a', ['Wanjiku Kariuki', '42'])).toEqual(['[PERSON_1]', '42']);
  });

  it('keeps category values so the model can still map the column', () => {
    const r = createRedactor();
    expect(redactSampleValues(r, 'department', ['Customer Success', 'Engineering'])).toEqual([
      'Customer Success',
      'Engineering',
    ]);
    expect(redactSampleValues(r, 'job_title', ['Senior Engineer'])).toEqual(['Senior Engineer']);
  });

  it('treats ID and email columns by their values, not as names', () => {
    const r = createRedactor();
    expect(redactSampleValues(r, 'employee_id', ['EMP-0001'])).toEqual(['[ID_1]']);
    expect(redactSampleValues(r, 'manager_email', ['a.b@acme.com'])).toEqual(['[EMAIL_1]']);
    expect(redactSampleValues(r, 'employee_name', ['a.b@acme.com'])).toEqual(['[EMAIL_1]']);
  });

  it('keeps empty samples and dates', () => {
    const r = createRedactor();
    expect(redactSampleValues(r, 'hire_date', ['', '2023-01-15'])).toEqual(['', '2023-01-15']);
  });

  it('looksLikePersonName matches two to four capitalised words', () => {
    expect(looksLikePersonName('Wanjiku Kariuki')).toBe(true);
    expect(looksLikePersonName("Mary-Jane O'Neil")).toBe(true);
    expect(looksLikePersonName('Engineering')).toBe(false);
    expect(looksLikePersonName('senior engineer')).toBe(false);
  });
});

// ── Gemini block and prompt logging ───────────────────────────────────────────

const ok = (content: string) => ({ choices: [{ message: { content } }] });
const rateLimited = () => Object.assign(new Error('rate limited'), { status: 429 });

describe('provider rules for customer data', () => {
  const env = { ...process.env };

  beforeEach(() => {
    clearClientCache();
    createByBaseURL.clear();
    process.env.AI_PROVIDER = 'groq';
    process.env.GROQ_API_KEY = 'test-groq';
    process.env.GEMINI_API_KEY = 'test-gemini';
    delete process.env.GEMINI_ALLOW_CUSTOMER_DATA;
    delete process.env.AI_LOG_PROMPTS;
  });

  afterEach(() => {
    process.env = { ...env };
    vi.restoreAllMocks();
  });

  function mockProviders(groq: () => unknown) {
    // Build both clients so their create mocks exist.
    const groqClient = getAIClient();
    const geminiCreate = vi.fn().mockResolvedValue(ok('from gemini'));
    process.env.AI_PROVIDER = 'gemini';
    getAIClient();
    process.env.AI_PROVIDER = 'groq';
    createByBaseURL.get(PROVIDERS.gemini.baseURL)!.mockImplementation(geminiCreate);
    createByBaseURL.get(PROVIDERS.groq.baseURL)!.mockImplementation(async () => groq());
    return { groqClient, geminiCreate };
  }

  it('never falls back to the Gemini free tier for customer data', async () => {
    const { geminiCreate } = mockProviders(() => {
      throw rateLimited();
    });

    await expect(
      callWithFallback({ messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toBeInstanceOf(AIRateLimitError);
    expect(geminiCreate).not.toHaveBeenCalled();
  });

  it('still falls back to Gemini for prompts marked as having no customer data', async () => {
    const { geminiCreate } = mockProviders(() => {
      throw rateLimited();
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const out = await callWithFallback({
      messages: [{ role: 'user', content: 'x' }],
      containsCustomerData: false,
    });
    expect(out).toBe('from gemini');
    expect(geminiCreate).toHaveBeenCalledOnce();
  });

  it('allows Gemini for customer data only when GEMINI_ALLOW_CUSTOMER_DATA=true', async () => {
    process.env.GEMINI_ALLOW_CUSTOMER_DATA = 'true';
    const { geminiCreate } = mockProviders(() => {
      throw rateLimited();
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await callWithFallback({ messages: [{ role: 'user', content: 'x' }] });
    expect(geminiCreate).toHaveBeenCalledOnce();
  });

  it('getAIClient swaps Gemini for Groq when the prompt has customer data', () => {
    process.env.AI_PROVIDER = 'gemini';
    expect(getAIClient().provider.name).toBe('gemini');
    expect(getAIClient({ containsCustomerData: true }).provider.name).toBe('groq');
  });

  it('getAIClient refuses customer data when only Gemini is configured', () => {
    process.env.AI_PROVIDER = 'gemini';
    delete process.env.GROQ_API_KEY;
    expect(() => getAIClient({ containsCustomerData: true })).toThrow(AIProviderError);
  });

  it('logged prompts built from seed data contain no seed names, emails or IDs', async () => {
    process.env.AI_LOG_PROMPTS = 'true';
    const logged: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    mockProviders(() => ok('[PERSON_1] left in March; see [EMAIL_1].'));

    // 1. Column mapping: sample values straight from a seed-like export.
    const mapRedactor = createRedactor();
    const columns = {
      'Employee Name': seedEmployees.slice(0, 3).map((e) => e.fullName),
      'Work Email': seedEmployees.slice(0, 3).map((e) => e.email),
      'Staff ID': seedEmployees.slice(0, 3).map((e) => e.externalId),
      Candidate: seedCandidates.slice(0, 3).map((c) => c.name),
      'Column 7': seedCandidates.slice(3, 6).map((c) => c.name),
      Department: ['Engineering', 'Sales', 'People'],
    };
    const mapperPrompt = JSON.stringify(
      Object.entries(columns).map(([name, samples]) => ({
        sourceField: name,
        samples: redactSampleValues(mapRedactor, name, samples),
      })),
    );
    await callWithFallback({ messages: [{ role: 'user', content: mapperPrompt }], source: 'columnMapper' });

    // 2. Copilot: free text that names seed people, with org-wide name list.
    const orgRedactor = createRedactor({ names: seedNames });
    const target = seedEmployees[4]!;
    const candidate = seedCandidates[2]!;
    const question = `Why did ${target.fullName} (${target.email}, ${target.externalId}) leave? Also how is ${
      candidate.name.split(' ')[0]
    } doing, and did ${candidate.email} accept?`;
    const reply = await callWithFallback({
      messages: orgRedactor.redactMessages([
        { role: 'system', content: 'Headcount 120, attrition 8.3%, Engineering: 40, Sales: 25' },
        { role: 'user', content: question },
      ]),
      source: 'copilot',
    });

    expect(logged.length).toBe(2);
    for (const line of logged) expect(findLeaks(line)).toEqual([]);
    // The user still reads real names in the reply.
    expect(orgRedactor.restore(reply)).toBe(`${target.fullName} left in March; see ${target.email}.`);
  });
});
