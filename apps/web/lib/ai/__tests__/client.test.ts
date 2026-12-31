/**
 * Unit tests for the @platform/ai client layer.
 * Run with: npx vitest (after adding vitest as a devDependency)
 * These tests mock the OpenAI SDK — no real API calls are made.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ── Mock the openai module before importing our code ──────────────────────────

vi.mock('openai', () => {
  const MockOpenAI = vi.fn().mockImplementation(() => ({
    chat: { completions: { create: vi.fn() } },
  }));
  return { default: MockOpenAI };
});

// ── Imports under test ────────────────────────────────────────────────────────

import { clearClientCache, getAIClient, getClientForProvider } from '@platform/ai';
import {
  parseAIError,
  AIRateLimitError,
  AIAuthError,
  AIContextLengthError,
  AIProviderError,
} from '@platform/ai';
import { PROVIDERS } from '@platform/ai';

// ── Helpers ───────────────────────────────────────────────────────────────────

function setProvider(name: string) {
  process.env.AI_PROVIDER = name;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('getAIClient()', () => {
  beforeEach(() => {
    clearClientCache();
    process.env.GROQ_API_KEY = 'test-groq-key';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
  });

  afterEach(() => {
    delete process.env.AI_PROVIDER;
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    clearClientCache();
  });

  it('returns an OpenAI-compatible client when provider is groq', () => {
    setProvider('groq');
    const { client, provider } = getAIClient();
    expect(client).toBeDefined();
    expect(provider.name).toBe('groq');
    expect(provider.baseURL).toBe('https://api.groq.com/openai/v1');
  });

  it('returns gemini provider when AI_PROVIDER=gemini', () => {
    setProvider('gemini');
    clearClientCache();
    const { client, provider } = getAIClient();
    expect(client).toBeDefined();
    expect(provider.name).toBe('gemini');
    expect(provider.baseURL).toContain('generativelanguage.googleapis.com');
  });

  it('returns mistral provider when AI_PROVIDER=mistral', () => {
    setProvider('mistral');
    clearClientCache();
    const { provider } = getAIClient();
    expect(provider.name).toBe('mistral');
    expect(provider.baseURL).toBe('https://api.mistral.ai/v1');
  });

  it('caches the client instance (same reference on repeat calls)', () => {
    setProvider('groq');
    const first = getAIClient();
    const second = getAIClient();
    expect(first.client).toBe(second.client);
  });

  it('returns different clients for different providers', () => {
    const groqClient = getClientForProvider('groq').client;
    clearClientCache();
    const geminiClient = getClientForProvider('gemini').client;
    expect(groqClient).not.toBe(geminiClient);
  });

  it('defaults to groq when AI_PROVIDER is not set', () => {
    delete process.env.AI_PROVIDER;
    clearClientCache();
    const { provider } = getAIClient();
    expect(provider.name).toBe('groq');
  });
});

describe('PROVIDERS config', () => {
  it('groq has correct rate limits for free tier', () => {
    expect(PROVIDERS.groq.requestsPerMinute).toBe(30);
    expect(PROVIDERS.groq.requestsPerDay).toBe(14400);
  });

  it('gemini has 1M context window', () => {
    expect(PROVIDERS.gemini.maxContextTokens).toBe(1_000_000);
  });

  it('mistral stays within the free plan of one request a second', () => {
    expect(PROVIDERS.mistral.requestsPerMinute).toBeLessThanOrEqual(60);
  });
});

describe('parseAIError()', () => {
  it('classifies status 429 as AIRateLimitError', () => {
    const raw = { status: 429, message: 'Too Many Requests' };
    const err = parseAIError(raw, 'groq');
    expect(err).toBeInstanceOf(AIRateLimitError);
    expect(err.statusCode).toBe(429);
    expect(err.provider).toBe('groq');
  });

  it('classifies status 401 as AIAuthError', () => {
    const raw = { status: 401, message: 'Unauthorized' };
    const err = parseAIError(raw, 'groq');
    expect(err).toBeInstanceOf(AIAuthError);
  });

  it('classifies status 403 as AIAuthError', () => {
    const raw = { status: 403, message: 'Forbidden' };
    const err = parseAIError(raw, 'gemini');
    expect(err).toBeInstanceOf(AIAuthError);
    expect(err.provider).toBe('gemini');
  });

  it('classifies context-length errors by message', () => {
    const raw = { status: 400, message: 'context length exceeded' };
    const err = parseAIError(raw, 'groq');
    expect(err).toBeInstanceOf(AIContextLengthError);
  });

  it('returns AIProviderError for unknown status codes', () => {
    const raw = { status: 503, message: 'Service Unavailable' };
    const err = parseAIError(raw, 'groq');
    expect(err).toBeInstanceOf(AIProviderError);
    expect(err.statusCode).toBe(503);
  });

  it('passes through existing AIProviderError instances unchanged', () => {
    const original = new AIRateLimitError('rate limited', 'groq', 5000);
    const result = parseAIError(original);
    expect(result).toBe(original);
  });

  it('extracts retryAfterMs from rate limit response headers', () => {
    const raw = {
      status: 429,
      message: 'Rate limited',
      headers: { 'retry-after': '30' },
    };
    const err = parseAIError(raw, 'groq') as AIRateLimitError;
    expect(err.retryAfterMs).toBe(30000);
  });
});
