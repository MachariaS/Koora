import { describe, expect, it } from 'vitest';
import { applyCleanup, describeCleanup, findColumnCleanup, findRowCleanup, findSpellings, isTotalRow, preferredSpellings, readNumberCell } from '../cleanup';

describe('clean-up rules (D3.4)', () => {
  it('reads numbers written with a currency, a percent sign or brackets', () => {
    const read = (v: unknown) => {
      const r = readNumberCell(v);
      return r && [r.value, r.unit];
    };
    expect(read('KES 1,200.50')).toEqual([1200.5, 'KES']);
    expect(read('Ksh. 1,200/=')).toEqual([1200, 'KES']);
    expect(read('$5')).toEqual([5, 'USD']);
    expect(read('-$5')).toEqual([-5, 'USD']);
    expect(read('45%')).toEqual([45, '%']);
    expect(read('(1,200)')).toEqual([-1200, '']);
    expect(read(12)).toEqual([12, '']);
    for (const v of ['1,20', '12 Main St', '2026-01', '+254 700 000 000', 'KES', '', null, '1.200,50']) expect(readNumberCell(v)).toBeNull();
  });

  it('offers numbers only when a column is mostly numbers in one unit', () => {
    expect(findColumnCleanup(['KES 1,200', '900', 'N/A', '']).numbers).toEqual({ count: 1, examples: ['KES 1,200'] });
    expect(findColumnCleanup(['KES 1,200', '$900']).numbers).toBeUndefined();
    expect(findColumnCleanup(['KES 1,200', 'Nairobi', 'Karen']).numbers).toBeUndefined();
    expect(findColumnCleanup(['1', '2']).numbers).toBeUndefined();
  });

  it('counts markers for no value, and leaves real answers alone', () => {
    expect(findColumnCleanup(['N/A', '-', 'None', 'Unknown', 'Karen']).blanks).toEqual({ count: 2, examples: ['N/A', '-'] });
  });

  it('merges spellings to the one in use, then the most common', () => {
    const values = ['Full-Time', 'full time', 'full time', 'Part time'];
    expect(preferredSpellings(values).get('full time')).toBe('full time');
    expect(preferredSpellings(values, ['Full Time']).get('full time')).toBe('Full Time');
    expect(findSpellings(values)).toEqual({ count: 1, examples: ['Full-Time → full time'] });
    expect(findSpellings(['Karen', 'Westlands'])).toBeNull();
  });

  it('finds total and repeated rows', () => {
    expect(isTotalRow({ a: '', b: 'Grand Total', c: 9 })).toBe(true);
    expect(isTotalRow({ a: 'Total Energies', b: 9 })).toBe(false);
    expect(isTotalRow({ a: 'Karen', b: 'Total' })).toBe(false);
    const rows = [{ a: 'x', b: 1 }, { a: 'x', b: '1 ' }, { a: '', b: '' }, { a: '', b: '' }, { a: 'Total', b: 2 }];
    expect(findRowCleanup(rows)).toEqual({ totals: { count: 1, examples: ['Total'] }, duplicates: { count: 1, examples: [] } });
  });

  it('applies only the rules kept, without changing the input', () => {
    const rows = [
      { clinic: 'Karen', fee: 'KES 1,000' },
      { clinic: 'karen', fee: '$5' },
      { clinic: 'Karen', fee: 'KES 1,000' },
      { clinic: 'N/A', fee: '200' },
      { clinic: 'Total', fee: '2,200' },
    ];
    const before = structuredClone(rows);
    const columns = [
      { sourceField: 'clinic', type: 'enum', cleanup: { blanks: true, merge: true } },
      { sourceField: 'fee', type: 'number', cleanup: { numbers: true } },
    ];
    const done = applyCleanup(rows, columns, { totals: true, duplicates: true });
    expect(done.rows).toEqual([
      { index: 0, row: { clinic: 'Karen', fee: 1000 } },
      { index: 1, row: { clinic: 'Karen', fee: null } },
      { index: 3, row: { clinic: null, fee: 200 } },
    ]);
    expect(done.summary).toEqual({ blanks: 1, numbers: 1, merged: 1, otherUnits: 1, totals: 1, duplicates: 1 });
    expect(rows).toEqual(before);
    expect(describeCleanup(done.summary)).toHaveLength(6);

    const none = applyCleanup(rows, columns.map(({ sourceField, type }) => ({ sourceField, type })));
    expect(none.rows.map((r) => r.row)).toEqual(before);
    expect(describeCleanup(none.summary)).toEqual([]);
  });
});
