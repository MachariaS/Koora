import { describe, expect, it } from 'vitest';
import {
  coerceCustomValue,
  customKeyFor,
  customKeyOf,
  customLabelFor,
  inferCustomType,
  sensitiveCategoryOf,
} from '@koora/db';

describe('custom field helpers', () => {
  it('flags health, religion and biometric columns by whole words only', () => {
    expect(sensitiveCategoryOf('Medical Condition')).toBe('health');
    expect(sensitiveCategoryOf('disabilityStatus')).toBe('health');
    expect(sensitiveCategoryOf('HIV status')).toBe('health');
    expect(sensitiveCategoryOf('Religion')).toBe('religion');
    expect(sensitiveCategoryOf('fingerprint_hash')).toBe('biometric');
    expect(sensitiveCategoryOf(null, 'Face ID enrolled')).toBe('biometric');
    for (const safe of ['Department', 'Snack budget', 'Cost centre', 'Shirt size', 'Faithfulness score']) {
      expect(sensitiveCategoryOf(safe)).toBeNull();
    }
  });

  it('makes stable keys and readable labels', () => {
    expect(customKeyFor('Shirt Size (EU)')).toBe('shirt_size_eu');
    expect(customKeyFor('2024 Rating')).toBe('f_2024_rating');
    expect(customKeyFor('!!!')).toBe('field');
    expect(customKeyOf('custom:cost_centre')).toBe('cost_centre');
    expect(customKeyOf('custom:Bad Key')).toBeNull();
    expect(customKeyOf('department')).toBeNull();
    expect(customLabelFor('costCentre')).toBe('Cost centre');
    expect(customLabelFor('last_review_date')).toBe('Last review date');
  });

  it('infers types from samples and coerces values safely', () => {
    expect(inferCustomType(['1,200', '300', 'KES 50'])).toBe('number');
    expect(inferCustomType(['2026-01-02', '3/4/2025'])).toBe('date');
    expect(inferCustomType(['M', 'L'])).toBe('string');
    expect(inferCustomType([])).toBe('string');
    expect(coerceCustomValue('12,500', 'number')).toBe(12500);
    expect(coerceCustomValue('abc', 'number')).toBeUndefined();
    expect(coerceCustomValue('2026-03-01', 'date')).toBe(new Date('2026-03-01').toISOString());
    expect(coerceCustomValue('nope', 'date')).toBeUndefined();
    expect(coerceCustomValue('  ', 'string')).toBeUndefined();
    expect(coerceCustomValue(' Blue ', 'enum')).toBe('Blue');
  });

  it('reads IDs as text but still reads a currency amount (K2)', () => {
    expect(inferCustomType(['APP-0001', 'APP-0002', 'APP-0003'])).toBe('string');
    expect(inferCustomType(['JOB-12', 'JOB-13', 'OFR-0007'])).toBe('string');
    expect(coerceCustomValue('APP-0001', 'number')).toBeUndefined();
    expect(inferCustomType(['KES 1,500', 'KES 200', 'USD1500', 'EUR .5'])).toBe('number');
    expect(coerceCustomValue('KES 1,500', 'number')).toBe(1500);
    expect(coerceCustomValue('USD1500', 'number')).toBe(1500);
    expect(coerceCustomValue('-25', 'number')).toBe(-25);
  });
});
