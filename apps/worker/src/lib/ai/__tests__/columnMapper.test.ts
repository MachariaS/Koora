/**
 * Unit tests for the column mapper.
 * Run with: npx vitest (after adding vitest as a devDependency)
 * These tests mock callWithFallback — no real API calls are made.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock @platform/ai so no real calls are made ───────────────────────────────

vi.mock('@platform/ai', async (importOriginal) => ({
  // Keep the real privacy layer (createRedactor, redactSampleValues).
  ...(await importOriginal<typeof import('@platform/ai')>()),
  callWithFallback: vi.fn(),
  withRetry: vi.fn().mockImplementation((fn: () => unknown) => fn()),
  getModel: vi.fn().mockReturnValue('llama-3.1-8b-instant'),
}));

import { callWithFallback } from '@platform/ai';
import { suggestColumnMappings } from '../columnMapper.js';

const mockCallWithFallback = vi.mocked(callWithFallback);

// ── Helpers ───────────────────────────────────────────────────────────────────

function validResponse(mappings: unknown[]): string {
  return JSON.stringify(mappings);
}

const fakeColumns = [
  { name: 'hire_date', sampleValues: ['2023-01-15', '2023-03-10', '2022-11-01'] },
  { name: 'emp_name', sampleValues: ['Alice Smith', 'Bob Jones', 'Carol White'] },
  { name: 'dept', sampleValues: ['Engineering', 'Sales', 'HR'] },
  { name: 'job_lvl', sampleValues: ['L3', 'Senior', 'IC2'] },
  { name: 'term_dt', sampleValues: ['2024-06-01', '', '2023-12-15'] },
];

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('suggestColumnMappings()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns empty array when no columns are provided', async () => {
    const result = await suggestColumnMappings({
      sourceColumns: [],
      organisationId: 'org-1',
    });
    expect(result).toEqual([]);
    expect(mockCallWithFallback).not.toHaveBeenCalled();
  });

  it('parses a valid AI response correctly', async () => {
    const mockMappings = [
      { sourceField: 'hire_date', canonicalField: 'startDate', confidence: 0.97, reasoning: 'Hire date maps to startDate' },
      { sourceField: 'emp_name', canonicalField: 'fullName', confidence: 0.95, reasoning: 'Employee name maps to fullName' },
      { sourceField: 'dept', canonicalField: 'department', confidence: 0.99, reasoning: 'Department abbreviation' },
      { sourceField: 'job_lvl', canonicalField: 'level', confidence: 0.88, reasoning: 'Job level maps to level' },
      { sourceField: 'term_dt', canonicalField: 'endDate', confidence: 0.93, reasoning: 'Termination date maps to endDate' },
    ];

    mockCallWithFallback.mockResolvedValueOnce(validResponse(mockMappings));

    const result = await suggestColumnMappings({
      sourceColumns: fakeColumns,
      organisationId: 'org-test',
    });

    expect(result).toHaveLength(5);
    expect(result[0]?.sourceField).toBe('hire_date');
    expect(result[0]?.canonicalField).toBe('startDate');
    expect(result[0]?.confidence).toBe(0.97);
  });

  it('strips markdown fences from AI response before parsing', async () => {
    const withFences = '```json\n' + validResponse([
      { sourceField: 'hire_date', canonicalField: 'startDate', confidence: 0.9, reasoning: 'ok' },
    ]) + '\n```';

    mockCallWithFallback.mockResolvedValueOnce(withFences);

    const result = await suggestColumnMappings({
      sourceColumns: [fakeColumns[0]!],
      organisationId: 'org-test',
    });

    expect(result).toHaveLength(1);
    expect(result[0]?.canonicalField).toBe('startDate');
  });

  it('returns confidence: 0 for all columns when AI returns malformed JSON', async () => {
    mockCallWithFallback.mockResolvedValueOnce('this is not json at all');

    const result = await suggestColumnMappings({
      sourceColumns: fakeColumns,
      organisationId: 'org-test',
    });

    expect(result).toHaveLength(5);
    for (const r of result) {
      expect(r.confidence).toBe(0);
      expect(r.canonicalField).toBeNull();
    }
  });

  it('returns confidence: 0 when AI call throws', async () => {
    mockCallWithFallback.mockRejectedValueOnce(new Error('network error'));

    const result = await suggestColumnMappings({
      sourceColumns: fakeColumns,
      organisationId: 'org-test',
    });

    expect(result).toHaveLength(5);
    for (const r of result) {
      expect(r.confidence).toBe(0);
    }
  });

  it('batches correctly — 52 columns produces 2 AI calls', async () => {
    const bigColumns = Array.from({ length: 52 }, (_, i) => ({
      name: `col_${i}`,
      sampleValues: ['a', 'b', 'c'],
    }));

    const batch1Response = Array.from({ length: 50 }, (_, i) => ({
      sourceField: `col_${i}`,
      canonicalField: null,
      confidence: 0,
      reasoning: 'no match',
    }));
    const batch2Response = [
      { sourceField: 'col_50', canonicalField: null, confidence: 0, reasoning: 'no match' },
      { sourceField: 'col_51', canonicalField: null, confidence: 0, reasoning: 'no match' },
    ];

    mockCallWithFallback
      .mockResolvedValueOnce(validResponse(batch1Response))
      .mockResolvedValueOnce(validResponse(batch2Response));

    const result = await suggestColumnMappings({
      sourceColumns: bigColumns,
      organisationId: 'org-big',
    });

    expect(mockCallWithFallback).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(52);
  });

  it('handles null canonicalField gracefully', async () => {
    const mockMappings = [
      { sourceField: 'xyz_field', canonicalField: null, confidence: 0, reasoning: 'No match found' },
    ];
    mockCallWithFallback.mockResolvedValueOnce(validResponse(mockMappings));

    const result = await suggestColumnMappings({
      sourceColumns: [{ name: 'xyz_field', sampleValues: ['foo'] }],
      organisationId: 'org-test',
    });

    expect(result[0]?.canonicalField).toBeNull();
    expect(result[0]?.confidence).toBe(0);
  });

  it('sends no seed names, emails or IDs to the model, and restores tokens in reasoning', async () => {
    const seedColumns = [
      { name: 'emp_name', sampleValues: ['Alice Kamau', 'Bob Omondi', 'Carol Njeri'] },
      { name: 'work_email', sampleValues: ['alice.kamau.1@acme.com', 'bob.omondi.2@acme.com', ''] },
      { name: 'employee_id', sampleValues: ['EMP-0001', 'EMP-0002', 'EMP-0003'] },
      { name: 'col_7', sampleValues: ['Wanjiku Kariuki', 'Brian Otieno', 'Faith Mumbi'] },
      { name: 'dept', sampleValues: ['Engineering', 'Sales', 'People'] },
    ];
    mockCallWithFallback.mockResolvedValueOnce(
      validResponse([
        { sourceField: 'emp_name', canonicalField: 'fullName', confidence: 0.9, reasoning: 'Values like [PERSON_1] are names' },
      ]),
    );

    const result = await suggestColumnMappings({ sourceColumns: seedColumns, organisationId: 'org-test' });

    const call = mockCallWithFallback.mock.calls[0]![0];
    const prompt = JSON.stringify(call.messages);
    for (const leak of ['Alice', 'Kamau', 'Omondi', 'Njeri', 'Wanjiku', 'Kariuki', 'Otieno', 'Mumbi', '@acme.com', 'EMP-000']) {
      expect(prompt).not.toContain(leak);
    }
    expect(prompt).toContain('Engineering');
    expect(call.containsCustomerData).toBe(true);
    expect(result[0]?.reasoning).toBe('Values like Alice Kamau are names');
  });
});
