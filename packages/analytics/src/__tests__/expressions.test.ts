import { describe, expect, it } from 'vitest';
import { ExpressionError, FORMULA_FUNCTIONS, compileExpression, monthsBetween, renameFields, type ExprField } from '../expressions';

const FIELDS: Record<string, ExprField> = {
  'Start date': { key: 'employee.startDate', type: 'date' },
  'End date': { key: 'employee.endDate', type: 'date' },
  Salary: { key: 'employee.attr.salary', type: 'number' },
  Bonus: { key: 'employee.attr.bonus', type: 'number' },
  Department: { key: 'employee.department', type: 'text' },
};
const resolve = (name: string) => {
  const f = FIELDS[name] ?? Object.values(FIELDS).find((x) => x.key === name);
  if (!f) throw new ExpressionError(`There is no field called "${name}" here.`);
  return f;
};
const NOW = new Date('2026-12-19T15:00:00Z');
const ROW: Record<string, unknown> = {
  'employee.startDate': new Date('2024-01-31'),
  'employee.endDate': null,
  'employee.attr.salary': 1200,
  'employee.attr.bonus': '300',
  'employee.department': 'Sales',
};
const run = (formula: string, row: Record<string, unknown> = {}) =>
  compileExpression(formula, resolve).evaluate((k) => ({ ...ROW, ...row })[k], NOW);
const fails = (formula: string) => {
  try {
    compileExpression(formula, resolve);
  } catch (err) {
    expect(err).toBeInstanceOf(ExpressionError);
    return (err as Error).message;
  }
  throw new Error(`"${formula}" should not compile`);
};

describe('calculated field formulas (D1.5)', () => {
  it('works out tenure to the end date, or to today', () => {
    const tenure = 'months_between([Start date], if_blank([End date], today()))';
    expect(run(tenure)).toBe(34);
    expect(run(tenure, { 'employee.endDate': new Date('2024-02-29') })).toBe(1);
    expect(run(`band(${tenure}, 12, 36)`)).toBe('12 to under 36');
    expect(run(`band(${tenure}, 12, 36)`, { 'employee.startDate': new Date('2026-12-01') })).toBe('Under 12');
    expect(run(`band(${tenure}, 12, 36)`, { 'employee.startDate': new Date('2023-12-19') })).toBe('36 and over');
  });

  it('follows the usual order of arithmetic', () => {
    expect(run('[Salary] + [Bonus] * 2')).toBe(1800);
    expect(run('([Salary] + [Bonus]) * 2')).toBe(3000);
    expect(run('[Salary] - [Bonus] - 100')).toBe(800);
    expect(run('-[Bonus] + 1')).toBe(-299);
    expect(run('round([Salary] / 7, 2)')).toBe(171.43);
  });

  it('gives an empty result for empty values and division by zero', () => {
    expect(run('[Salary] / ([Bonus] - 300)')).toBeNull();
    expect(run('[Salary] + [Bonus]', { 'employee.attr.bonus': null })).toBeNull();
    expect(run('[Salary] + if_blank([Bonus], 0)', { 'employee.attr.bonus': null })).toBe(1200);
    expect(run('[Salary] * 1', { 'employee.attr.salary': 'n/a' })).toBeNull();
    expect(run('year([Start date])', { 'employee.startDate': 'not a date' })).toBeNull();
  });

  it('chooses with if, and, or, not; an empty value passes no test', () => {
    const f = 'if([Salary] >= 2000, "High", [Salary] >= 1000 and [Department] = "sales", "Mid", "Low")';
    expect(run(f)).toBe('Mid');
    expect(run(f, { 'employee.attr.salary': 2500 })).toBe('High');
    expect(run(f, { 'employee.attr.salary': null })).toBe('Low');
    expect(run('not is_blank([End date])')).toBe(false);
    expect(run('if([Salary] != 5, 1, 0)', { 'employee.attr.salary': null })).toBe(0);
  });

  it('works with text and parts of dates', () => {
    expect(run('[Department] & " " & year([Start date])')).toBe('Sales 2024');
    expect(run('month_name([Start date])')).toBe('January');
    expect(run('weekday([Start date])')).toBe('Wednesday');
    expect(run('left(upper([Department]), 3)')).toBe('SAL');
    expect(run('contains([Department], "ALE")')).toBe(true);
  });

  it('counts whole months either way round', () => {
    const d = (s: string) => new Date(s);
    expect(monthsBetween(d('2026-01-31'), d('2026-02-28'))).toBe(1);
    expect(monthsBetween(d('2026-01-15'), d('2026-02-14'))).toBe(0);
    expect(monthsBetween(d('2026-02-15'), d('2026-01-15'))).toBe(-1);
    expect(Object.is(monthsBetween(d('2026-02-15'), d('2026-02-14')), -0)).toBe(false);
  });

  it('stores keys, so a formula survives renames, and shows labels', () => {
    const c = compileExpression('  if([Department] = "[Salary]", [Salary], [Bonus]) ', resolve);
    expect(c.stored).toBe('if([employee.department] = "[Salary]", [employee.attr.salary], [employee.attr.bonus])');
    expect(c.reads).toEqual(['employee.department', 'employee.attr.salary', 'employee.attr.bonus']);
    expect(c.type).toBe('number');
    const labels = Object.fromEntries(Object.entries(FIELDS).map(([label, f]) => [f.key, label]));
    expect(renameFields(c.stored, (k) => labels[k] ?? k)).toBe('if([Department] = "[Salary]", [Salary], [Bonus])');
  });

  it('explains what is wrong', () => {
    expect(fails('')).toMatch(/Write a formula/);
    expect(fails('1 + 2')).toMatch(/at least one field/);
    expect(fails('[Nope]')).toMatch(/no field called "Nope"/);
    expect(fails('[Salary] + [Department]')).toMatch(/needs a number, but got text/);
    expect(fails('[End date] - [Start date]')).toMatch(/days_between/);
    expect(fails('if([Salary] > 1, "a", 2)')).toMatch(/same kind of value/);
    expect(fails('[Salary] = blank')).toMatch(/is_blank/);
    expect(fails('band([Salary], 36, 12)')).toMatch(/smallest first/);
    expect(fails('[Salary] [Bonus]')).toMatch(/Did not expect/);
    expect(fails('round([Salary]')).toMatch(/to close round/);
    expect(fails('[Salary')).toMatch(/closing \]/);
  });

  it('has no way to reach SQL, JavaScript or anything else', () => {
    for (const f of ['[Salary]; drop table x', 'constructor([Salary])', '__proto__([Salary])', 'tostring([Salary])', 'process.exit(1)', '`x`', 'select([Salary])']) {
      fails(f);
    }
  });

  it('limits how big a formula can be', () => {
    expect(fails(`${'('.repeat(60)}[Salary]${')'.repeat(60)}`)).toMatch(/too many brackets/);
    expect(fails(`[Salary]${'+1'.repeat(200)}`)).toMatch(/too long/);
    expect(fails(`[Salary]${' '.repeat(1000)}`)).toMatch(/under 1,000/);
  });

  it('knows every function its help lists', () => {
    for (const { name } of FORMULA_FUNCTIONS) expect(fails(`${name}(`)).not.toMatch(/no function/);
  });
});
