import { describe, expect, it } from 'vitest';
import { greenhouseConnector, googleSheetsConnector, airtableConnector } from '@koora/connectors';
import { suggestCanonical } from '../columnSuggestion';
import { resolveConnector } from '../resolveConnector';

describe('suggestCanonical', () => {
  it.each([
    ['Name', 'fullName'],
    ['  Hire Date ', 'startDate'],
    ['Employee_ID', 'externalId'],
    ['WorkEmail', 'email'],
    ['Reports-To', 'managerId'],
    ['GRADE', 'level'],
  ])('maps the alias %j to %s with full confidence', (column, field) => {
    expect(suggestCanonical(column)).toEqual({ field, confidence: 1 });
  });

  it('falls back to fuzzy matching against canonical field names', () => {
    const { field, confidence } = suggestCanonical('Locaton');
    expect(field).toBe('location');
    expect(confidence).toBeGreaterThanOrEqual(0.6);
    expect(confidence).toBeLessThan(1);
  });

  it('returns no match for unrelated columns', () => {
    expect(suggestCanonical('Cost Centre')).toEqual({ field: null, confidence: 0 });
    expect(suggestCanonical('')).toEqual({ field: null, confidence: 0 });
  });
});

describe('resolveConnector', () => {
  it('returns the adapter for each supported kind', () => {
    expect(resolveConnector('GREENHOUSE')).toBe(greenhouseConnector);
    expect(resolveConnector('GOOGLE_SHEETS')).toBe(googleSheetsConnector);
    expect(resolveConnector('AIRTABLE')).toBe(airtableConnector);
  });

  it('throws for a kind with no adapter', () => {
    expect(() => resolveConnector('WORKDAY')).toThrow('No connector adapter registered for kind: WORKDAY');
  });
});
