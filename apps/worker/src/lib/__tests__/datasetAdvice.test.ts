import { beforeEach, describe, expect, it, vi } from 'vitest';

const advise = vi.hoisted(() => vi.fn());
vi.mock('../ai/datasetAdvisor.js', () => ({ adviseDataset: advise }));

import { suggestDataset } from '../datasetSuggestions';

const rows = [
  { 'Application ID': 'APP-0001', Stage: 'Screen', Salary: 'KES 1,500', Notes: 'ok' },
  { 'Application ID': 'APP-0002', Stage: 'Offer', Salary: 'KES 2,000', Notes: 'fine' },
  { 'Application ID': 'APP-0003', Stage: 'Hired', Salary: 'KES 900', Notes: 'good' },
];
const columns = Object.keys(rows[0]!);
const suggest = () => suggestDataset({ organisationId: 'org1', fileName: 'stage-history.csv', columns, rows });
const typeOf = (draft: Awaited<ReturnType<typeof suggest>>, field: string) => draft.columns.find((c) => c.sourceField === field)?.type;

beforeEach(() => advise.mockReset());

describe('suggestDataset and the AI’s types (K2)', () => {
  it('keeps an ID column as text, even when the AI calls it a number', async () => {
    advise.mockResolvedValue({ columns: [{ sourceField: 'Application ID', type: 'number' }, { sourceField: 'Notes', type: 'number' }] });
    const draft = await suggest();
    expect(typeOf(draft, 'Application ID')).toBe('string');
    expect(typeOf(draft, 'Notes')).toBe('string');
    expect(typeOf(draft, 'Salary')).toBe('number');
  });

  it('still lets the AI turn a number into text', async () => {
    advise.mockResolvedValue({ columns: [{ sourceField: 'Salary', type: 'string' }] });
    expect(typeOf(await suggest(), 'Salary')).toBe('string');
  });
});
