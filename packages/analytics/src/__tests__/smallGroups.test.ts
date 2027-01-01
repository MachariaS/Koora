import { describe, expect, it } from 'vitest';
import { cellId, hideSmall } from '../smallGroups';

interface Rec {
  who: string;
  row: string | null;
  column?: string;
}
/** `n` people of one group, one record each. */
const group = (row: string | null, n: number, column?: string): Rec[] => Array.from({ length: n }, (_, i) => ({ who: `${row}-${column ?? ''}-${i}`, row, column }));
const hide = (records: Rec[], split = false) => hideSmall(records, (r) => r.who, (r) => r.row, split ? (r) => r.column! : undefined);

describe('hiding small groups (F5)', () => {
  it('hides groups under five people, and everything when there are under five in all', () => {
    const { all, rows } = hide([...group('Engineering', 11), ...group('Finance', 4), ...group('People', 2)]);
    expect(all).toBe(false);
    expect([...rows].sort()).toEqual(['Finance', 'People']);
    expect(hide(group('Finance', 4)).all).toBe(true);
    // No records is no data, which is not the same as too few people.
    expect(hide([]).all).toBe(false);
  });

  it('counts people, not rows', () => {
    const repeated = Array.from({ length: 14 }, (_, i): Rec => ({ who: `p${i % 2}`, row: 'People' }));
    expect([...hide([...group('Sales', 9), ...repeated, ...group('Product', 3)]).rows].sort()).toEqual(['People', 'Product']);
  });

  it('hides the next smallest too when a hidden group could be worked out from the total', () => {
    expect([...hide([...group('Engineering', 11), ...group('Sales', 7), ...group('Success', 6), ...group('People', 2)]).rows].sort()).toEqual(['People', 'Success']);
    // Together they are already five people, so the rest can stay.
    expect([...hide([...group('Engineering', 11), ...group('Finance', 3), ...group('People', 2)]).rows].sort()).toEqual(['Finance', 'People']);
  });

  it('counts people no row can show as hidden already', () => {
    expect([...hide([...group('Engineering', 11), ...group('Sales', 7), ...group(null, 1)]).rows]).toEqual(['Sales']);
    expect([...hide([...group('Engineering', 11), ...group('Sales', 7), ...group(null, 6)]).rows]).toEqual([]);
  });

  it('protects each cell of a second breakdown along its row and down its column', () => {
    const records = [
      ...group('Engineering', 8, 'H1'), ...group('Engineering', 8, 'H2'), ...group('Engineering', 9, 'H3'),
      ...group('Sales', 7, 'H1'), ...group('Sales', 2, 'H2'), ...group('Sales', 9, 'H3'),
      ...group('Support', 9, 'H1'), ...group('Support', 9, 'H2'), ...group('Support', 9, 'H3'),
    ];
    const { rows, columns, cells } = hide(records, true);
    expect([rows.size, columns.size]).toEqual([0, 0]);
    // Sales H2 has two people. Its row needs Sales H1 hidden with it, and its column Engineering H2.
    expect(cells.has(cellId('Sales', 'H2'))).toBe(true);
    expect(cells.has(cellId('Sales', 'H1'))).toBe(true);
    expect(cells.has(cellId('Engineering', 'H2'))).toBe(true);
    // No line that shows its total has a single hidden cell of a few people left in it.
    for (const [line, at] of [...['Engineering', 'Sales', 'Support'].map((r) => [r, 'row'] as const), ...['H1', 'H2', 'H3'].map((c) => [c, 'column'] as const)]) {
      const people = new Set(records.filter((r) => r[at] === line && cells.has(cellId(r.row!, r.column!))).map((r) => r.who));
      expect(people.size === 0 || people.size >= 5).toBe(true);
    }
  });

  it('hides the cells of a hidden row, which would add up to it', () => {
    const { rows, cells } = hide([...group('A', 20, 'x'), ...group('B', 6, 'x'), ...group('C', 2, 'x')], true);
    expect([...rows].sort()).toEqual(['B', 'C']);
    expect(cells.has(cellId('B', 'x'))).toBe(true);
  });
});
