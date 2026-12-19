// ── Calculated field formulas (D1.5) ─────────────────────────────────────────
// A small formula language for one record at a time, e.g.
//   band(months_between([Start date], if_blank([End date], today())), 12, 36)
// A formula is parsed and type-checked into a tree, and the tree is evaluated
// on rows already loaded for the organisation. Nothing in it reaches SQL or
// JavaScript's own evaluation. Pure: no database, no imports.

export type ExprType = 'number' | 'text' | 'date' | 'yesno';
export type ExprValue = number | string | Date | boolean | null;

export const MAX_FORMULA_LENGTH = 1_000;
const MAX_DEPTH = 40;
const MAX_NODES = 250;

export class ExpressionError extends Error {}

/** What a field name in a formula stands for. */
export interface ExprField {
  key: string;
  type: ExprType;
}

export interface CompiledExpression {
  type: ExprType;
  /** Field keys the formula reads, each once. */
  reads: string[];
  /** The formula with every field written as its key, which survives renames. */
  stored: string;
  evaluate: (read: (fieldKey: string) => unknown, now?: Date) => ExprValue;
}

// ── Reading the text ─────────────────────────────────────────────────────────

type Token =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'text'; value: string; at: number }
  | { kind: 'field'; value: string; at: number; end: number }
  | { kind: 'word'; value: string; at: number }
  | { kind: 'op'; value: string; at: number }
  | { kind: 'end'; value: ''; at: number };

const OPERATORS = ['<=', '>=', '!=', '<>', '=', '<', '>', '+', '-', '*', '/', '&', '(', ')', ','];

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    if (rest[0] === '[') {
      const close = source.indexOf(']', i);
      const name = close < 0 ? '' : source.slice(i + 1, close).trim();
      if (close < 0) throw new ExpressionError('A field name is missing its closing ].');
      if (!name) throw new ExpressionError('Put a field name between [ and ].');
      tokens.push({ kind: 'field', value: name, at: i, end: close + 1 });
      i = close + 1;
      continue;
    }
    if (rest[0] === '"') {
      const close = source.indexOf('"', i + 1);
      if (close < 0) throw new ExpressionError('A piece of text is missing its closing quote.');
      tokens.push({ kind: 'text', value: source.slice(i + 1, close), at: i });
      i = close + 1;
      continue;
    }
    const number = /^\d+(\.\d+)?/.exec(rest);
    if (number) {
      tokens.push({ kind: 'number', value: Number(number[0]), at: i });
      i += number[0].length;
      continue;
    }
    const word = /^[a-z_][a-z0-9_]*/i.exec(rest);
    if (word) {
      tokens.push({ kind: 'word', value: word[0].toLowerCase(), at: i });
      i += word[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => rest.startsWith(o));
    if (!op) throw new ExpressionError(`"${rest[0]}" cannot be used in a formula.`);
    tokens.push({ kind: 'op', value: op === '<>' ? '!=' : op, at: i });
    i += op.length;
  }
  tokens.push({ kind: 'end', value: '', at: source.length });
  return tokens;
}

// ── Functions ────────────────────────────────────────────────────────────────

interface Context {
  read: (fieldKey: string) => unknown;
  now: Date;
}
/** `type` is null only for the word blank, which fits anywhere. */
interface Node {
  type: ExprType | null;
  run: (ctx: Context) => ExprValue;
  /** Set when the node is a plain number, for functions that need fixed ones. */
  constant?: number;
}

const TYPE_NAMES: Record<ExprType, string> = { number: 'a number', text: 'text', date: 'a date', yesno: 'a yes/no test' };

const DAY = 86_400_000;
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export function daysBetween(from: Date, to: Date): number {
  return Math.round((utcDay(to) - utcDay(from)) / DAY);
}

/** Whole months completed; negative when the second date is earlier. 31 Jan to 28 Feb counts as one. */
export function monthsBetween(from: Date, to: Date): number {
  if (utcDay(to) < utcDay(from)) return 0 - monthsBetween(to, from);
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  const lastDay = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 0)).getUTCDate();
  return to.getUTCDate() < Math.min(from.getUTCDate(), lastDay) ? months - 1 : months;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function finite(n: number): number | null {
  return Number.isFinite(n) ? n : null;
}

function asText(v: ExprValue): string {
  if (v === null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}

interface Simple {
  params: ExprType[];
  /** How many of the last parameters may be left out. */
  optional?: number;
  /** The last parameter may repeat. */
  repeat?: boolean;
  returns: ExprType;
  /** Arguments are never blank: a blank argument makes the result blank. */
  apply: (args: any[], ctx: Context) => ExprValue;
}

const SIMPLE: Record<string, Simple> = {
  today: { params: [], returns: 'date', apply: (_a, ctx) => new Date(utcDay(ctx.now)) },
  days_between: { params: ['date', 'date'], returns: 'number', apply: ([a, b]) => daysBetween(a, b) },
  months_between: { params: ['date', 'date'], returns: 'number', apply: ([a, b]) => monthsBetween(a, b) },
  years_between: { params: ['date', 'date'], returns: 'number', apply: ([a, b]) => Math.trunc(monthsBetween(a, b) / 12) + 0 },
  year: { params: ['date'], returns: 'number', apply: ([d]) => d.getUTCFullYear() },
  quarter: { params: ['date'], returns: 'number', apply: ([d]) => Math.floor(d.getUTCMonth() / 3) + 1 },
  month: { params: ['date'], returns: 'number', apply: ([d]) => d.getUTCMonth() + 1 },
  month_name: { params: ['date'], returns: 'text', apply: ([d]) => MONTHS[d.getUTCMonth()]! },
  weekday: { params: ['date'], returns: 'text', apply: ([d]) => WEEKDAYS[d.getUTCDay()]! },
  round: {
    params: ['number', 'number'],
    optional: 1,
    returns: 'number',
    apply: ([n, places = 0]) => {
      const by = 10 ** Math.min(6, Math.max(0, Math.trunc(places)));
      return finite(Math.round(n * by) / by);
    },
  },
  abs: { params: ['number'], returns: 'number', apply: ([n]) => Math.abs(n) },
  smallest: { params: ['number'], repeat: true, returns: 'number', apply: (args) => Math.min(...args) },
  largest: { params: ['number'], repeat: true, returns: 'number', apply: (args) => Math.max(...args) },
  upper: { params: ['text'], returns: 'text', apply: ([t]) => t.toUpperCase() },
  lower: { params: ['text'], returns: 'text', apply: ([t]) => t.toLowerCase() },
  trim: { params: ['text'], returns: 'text', apply: ([t]) => t.trim() },
  left: { params: ['text', 'number'], returns: 'text', apply: ([t, n]) => t.slice(0, Math.max(0, Math.trunc(n))) },
  contains: { params: ['text', 'text'], returns: 'yesno', apply: ([t, part]) => t.toLowerCase().includes(part.toLowerCase()) },
};

/** For the editor's help and the AI's instructions. */
export const FORMULA_FUNCTIONS: Array<{ name: string; use: string; does: string }> = [
  { name: 'if', use: 'if(test, value, otherwise)', does: 'Picks a value. More test and value pairs can come before the last one.' },
  { name: 'band', use: 'band(number, 12, 36)', does: 'Sorts numbers into groups: Under 12, 12 to under 36, 36 and over.' },
  { name: 'if_blank', use: 'if_blank(value, instead)', does: 'Uses the second value when the first is empty.' },
  { name: 'is_blank', use: 'is_blank(value)', does: 'Whether a value is empty.' },
  { name: 'today', use: 'today()', does: 'Today’s date.' },
  { name: 'days_between', use: 'days_between(from, to)', does: 'Days from one date to another.' },
  { name: 'months_between', use: 'months_between(from, to)', does: 'Whole months from one date to another.' },
  { name: 'years_between', use: 'years_between(from, to)', does: 'Whole years from one date to another.' },
  { name: 'year', use: 'year(date)', does: 'The year, as a number. quarter(date) and month(date) work the same way.' },
  { name: 'month_name', use: 'month_name(date)', does: 'The month’s name.' },
  { name: 'weekday', use: 'weekday(date)', does: 'The day of the week.' },
  { name: 'round', use: 'round(number, places)', does: 'Rounds a number.' },
  { name: 'abs', use: 'abs(number)', does: 'The number without its minus sign.' },
  { name: 'smallest', use: 'smallest(a, b)', does: 'The smallest of several numbers. largest(a, b) gives the largest.' },
  { name: 'contains', use: 'contains(text, "part")', does: 'Whether text has a part in it, in any letter case.' },
  { name: 'upper', use: 'upper(text)', does: 'Capital letters. lower(text) and trim(text) tidy text too.' },
  { name: 'left', use: 'left(text, 3)', does: 'The first characters of some text.' },
  { name: 'text', use: 'text(value)', does: 'Turns a number or date into text, so it can be used as a group.' },
];

const FUNCTION_NAMES = [...Object.keys(SIMPLE), 'if', 'band', 'if_blank', 'is_blank', 'text'];

// ── Parsing and type checking ────────────────────────────────────────────────

function expectType(node: Node, want: ExprType, where: string): Node {
  if (node.type !== null && node.type !== want) {
    throw new ExpressionError(`${where} needs ${TYPE_NAMES[want]}, but got ${TYPE_NAMES[node.type]}.`);
  }
  return node;
}

/** The one type several values share; blank fits with anything. */
function commonType(nodes: Node[], where: string): ExprType | null {
  const types = [...new Set(nodes.map((n) => n.type).filter((t): t is ExprType => t !== null))];
  if (types.length > 1) {
    throw new ExpressionError(`${where} must give the same kind of value each time, not ${TYPE_NAMES[types[0]!]} and ${TYPE_NAMES[types[1]!]}.`);
  }
  return types[0] ?? null;
}

function order(a: ExprValue, b: ExprValue): number {
  const form = (v: ExprValue) => (v instanceof Date ? utcDay(v) : typeof v === 'string' ? v.trim().toLowerCase() : Number(v));
  const [x, y] = [form(a), form(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

const COMPARE: Record<string, (o: number) => boolean> = {
  '=': (o) => o === 0,
  '!=': (o) => o !== 0,
  '<': (o) => o < 0,
  '<=': (o) => o <= 0,
  '>': (o) => o > 0,
  '>=': (o) => o >= 0,
};

function typedValue(v: unknown, type: ExprType): ExprValue {
  if (v === null || v === undefined || v === '') return null;
  if (type === 'number') return finite(Number(v));
  if (type === 'date') {
    const d = v instanceof Date ? v : new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return type === 'yesno' ? Boolean(v) : String(v);
}

/**
 * Parses and checks a formula. `resolve` turns a field name or key into a
 * field, and throws an ExpressionError when there is none.
 */
export function compileExpression(source: string, resolve: (name: string) => ExprField, maxLength = MAX_FORMULA_LENGTH): CompiledExpression {
  if (!source.trim()) throw new ExpressionError('Write a formula first.');
  if (source.length > maxLength) throw new ExpressionError(`Keep the formula under ${maxLength.toLocaleString('en')} characters.`);
  const tokens = tokenize(source);
  const reads = new Set<string>();
  const named: Array<{ at: number; end: number; key: string }> = [];
  let pos = 0;
  let depth = 0;
  let nodes = 0;

  const peek = () => tokens[pos]!;
  const isOp = (...ops: string[]) => peek().kind === 'op' && ops.includes(peek().value as string);
  const isWord = (w: string) => peek().kind === 'word' && peek().value === w;
  const describe = (t: Token) => (t.kind === 'end' ? 'the end of the formula' : `"${t.value}"`);
  function take(op: string, after: string): void {
    if (!isOp(op)) throw new ExpressionError(`Expected "${op}" ${after}, but found ${describe(peek())}.`);
    pos++;
  }
  function made(node: Node): Node {
    if (++nodes > MAX_NODES) throw new ExpressionError('This formula is too long. Split it into simpler ones.');
    return node;
  }

  function parseOr(): Node {
    if (++depth > MAX_DEPTH) throw new ExpressionError('This formula has too many brackets inside each other.');
    let left = parseAnd();
    while (isWord('or')) {
      pos++;
      const a = expectType(left, 'yesno', '"or"');
      const b = expectType(parseAnd(), 'yesno', '"or"');
      left = made({ type: 'yesno', run: (c) => a.run(c) === true || b.run(c) === true });
    }
    depth--;
    return left;
  }

  function parseAnd(): Node {
    let left = parseNot();
    while (isWord('and')) {
      pos++;
      const a = expectType(left, 'yesno', '"and"');
      const b = expectType(parseNot(), 'yesno', '"and"');
      left = made({ type: 'yesno', run: (c) => a.run(c) === true && b.run(c) === true });
    }
    return left;
  }

  function parseNot(): Node {
    if (!isWord('not')) return parseComparison();
    let negate = false;
    while (isWord('not')) {
      pos++;
      negate = !negate;
    }
    const a = expectType(parseComparison(), 'yesno', '"not"');
    return made({ type: 'yesno', run: (c) => (a.run(c) === true) !== negate });
  }

  function parseComparison(): Node {
    const a = parseSum();
    if (!isOp('=', '!=', '<', '<=', '>', '>=')) return a;
    const op = peek().value as string;
    pos++;
    const b = parseSum();
    if (a.type === null || b.type === null) throw new ExpressionError('To test for an empty value, use is_blank().');
    if (a.type !== b.type) {
      throw new ExpressionError(`"${op}" cannot compare ${TYPE_NAMES[a.type]} with ${TYPE_NAMES[b.type]}.`);
    }
    const test = COMPARE[op]!;
    return made({
      type: 'yesno',
      run: (c) => {
        const [x, y] = [a.run(c), b.run(c)];
        // An empty value is neither equal to, above nor below anything.
        return x === null || y === null ? null : test(order(x, y));
      },
    });
  }

  function arithmetic(op: string, a: Node, b: Node): Node {
    for (const side of [a, b]) {
      if (side.type === 'date') {
        throw new ExpressionError('Dates cannot be added or subtracted. Use days_between(), months_between() or years_between().');
      }
      expectType(side, 'number', `"${op}"`);
    }
    return made({
      type: 'number',
      run: (c) => {
        const [x, y] = [a.run(c), b.run(c)] as [number | null, number | null];
        if (x === null || y === null) return null;
        return finite(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x / y);
      },
    });
  }

  function parseSum(): Node {
    let left = parseProduct();
    while (isOp('+', '-', '&')) {
      const op = peek().value as string;
      pos++;
      const right = parseProduct();
      if (op === '&') {
        const a = left;
        left = made({ type: 'text', run: (c) => asText(a.run(c)) + asText(right.run(c)) });
      } else left = arithmetic(op, left, right);
    }
    return left;
  }

  function parseProduct(): Node {
    let left = parseUnary();
    while (isOp('*', '/')) {
      const op = peek().value as string;
      pos++;
      left = arithmetic(op, left, parseUnary());
    }
    return left;
  }

  function parseUnary(): Node {
    let negate = false;
    while (isOp('-')) {
      pos++;
      negate = !negate;
    }
    const a = parsePrimary();
    if (!negate) return a;
    expectType(a, 'number', '"-"');
    return made({
      type: 'number',
      ...(a.constant !== undefined ? { constant: -a.constant } : {}),
      run: (c) => {
        const v = a.run(c) as number | null;
        return v === null ? null : -v;
      },
    });
  }

  function parsePrimary(): Node {
    const t = peek();
    pos++;
    if (t.kind === 'number') return made({ type: 'number', constant: t.value, run: () => t.value });
    if (t.kind === 'text') return made({ type: 'text', run: () => t.value });
    if (t.kind === 'field') {
      const field = resolve(t.value);
      reads.add(field.key);
      named.push({ at: t.at, end: t.end, key: field.key });
      return made({ type: field.type, run: (c) => typedValue(c.read(field.key), field.type) });
    }
    if (t.kind === 'op' && t.value === '(') {
      const inner = parseOr();
      take(')', 'to close the bracket');
      return inner;
    }
    if (t.kind === 'word') {
      if (t.value === 'blank') return made({ type: null, run: () => null });
      if (t.value === 'yes' || t.value === 'no') return made({ type: 'yesno', run: () => t.value === 'yes' });
      if (isOp('(')) return parseCall(t.value);
      throw new ExpressionError(`"${t.value}" is not known. Write field names in square brackets, like [Start date], and text in quotes.`);
    }
    throw new ExpressionError(`Expected a value, but found ${describe(t)}.`);
  }

  function parseCall(name: string): Node {
    if (!FUNCTION_NAMES.includes(name)) throw new ExpressionError(`There is no function called ${name}().`);
    take('(', `after ${name}`);
    const args: Node[] = [];
    if (!isOp(')')) {
      args.push(parseOr());
      while (isOp(',')) {
        pos++;
        args.push(parseOr());
      }
    }
    take(')', `to close ${name}()`);

    if (name === 'if') {
      if (args.length < 3 || args.length % 2 === 0) throw new ExpressionError('if() needs a test, a value, and a value for otherwise.');
      const tests: Array<[Node, Node]> = [];
      for (let i = 0; i + 1 < args.length; i += 2) tests.push([expectType(args[i]!, 'yesno', 'The test in if()'), args[i + 1]!]);
      const otherwise = args.at(-1)!;
      return made({
        type: commonType([...tests.map(([, v]) => v), otherwise], 'if()'),
        run: (c) => (tests.find(([test]) => test.run(c) === true)?.[1] ?? otherwise).run(c),
      });
    }
    if (name === 'band') {
      const [value, ...edges] = args;
      if (!value || !edges.length) throw new ExpressionError('band() needs a number and at least one limit, like band([Age], 30, 50).');
      expectType(value, 'number', 'band()');
      const limits = edges.map((e) => e.constant);
      if (limits.some((l, i) => l === undefined || (i > 0 && l <= limits[i - 1]!))) {
        throw new ExpressionError('The limits in band() must be plain numbers, smallest first.');
      }
      const at = limits as number[];
      return made({
        type: 'text',
        run: (c) => {
          const v = value.run(c) as number | null;
          if (v === null) return null;
          const i = at.findIndex((l) => v < l);
          return i === 0 ? `Under ${at[0]}` : i < 0 ? `${at.at(-1)} and over` : `${at[i - 1]} to under ${at[i]}`;
        },
      });
    }
    if (name === 'if_blank') {
      if (args.length !== 2) throw new ExpressionError('if_blank() needs a value and what to use instead.');
      const [a, b] = args as [Node, Node];
      return made({ type: commonType(args, 'if_blank()'), run: (c) => a.run(c) ?? b.run(c) });
    }
    if (name === 'is_blank') {
      if (args.length !== 1) throw new ExpressionError('is_blank() needs one value.');
      return made({ type: 'yesno', run: (c) => args[0]!.run(c) === null });
    }
    if (name === 'text') {
      if (args.length !== 1) throw new ExpressionError('text() needs one value.');
      return made({
        type: 'text',
        run: (c) => {
          const v = args[0]!.run(c);
          return v === null ? null : asText(v);
        },
      });
    }

    const fn = SIMPLE[name]!;
    const least = fn.params.length - (fn.optional ?? 0);
    if (args.length < least || (!fn.repeat && args.length > fn.params.length)) {
      throw new ExpressionError(
        `${name}() needs ${fn.repeat ? 'at least one value' : fn.params.length === 0 ? 'nothing between its brackets' : `${least}${fn.optional ? ` or ${fn.params.length}` : ''} value${fn.params.length === 1 ? '' : 's'}`}.`,
      );
    }
    args.forEach((a, i) => expectType(a, fn.params[Math.min(i, fn.params.length - 1)]!, `${name}()`));
    return made({
      type: fn.returns,
      run: (c) => {
        const values = args.map((a) => a.run(c));
        return values.some((v) => v === null) ? null : fn.apply(values, c);
      },
    });
  }

  const root = parseOr();
  if (peek().kind !== 'end') throw new ExpressionError(`Did not expect ${describe(peek())} here.`);
  if (root.type === null) throw new ExpressionError('This formula is always empty.');
  if (reads.size === 0) throw new ExpressionError('Use at least one field, like [Start date].');

  let stored = source.trim();
  const offset = source.length - source.trimStart().length;
  for (const n of [...named].reverse()) stored = `${stored.slice(0, n.at - offset)}[${n.key}]${stored.slice(n.end - offset)}`;

  return {
    type: root.type,
    reads: [...reads],
    stored,
    evaluate: (read, now = new Date()) => root.run({ read, now }),
  };
}

/** Rewrites the [field] names in a stored formula, e.g. keys to labels for people to read. */
export function renameFields(formula: string, rename: (key: string) => string): string {
  return formula
    .split(/("[^"]*")/)
    .map((part) => (part.startsWith('"') ? part : part.replace(/\[([^\]]+)\]/g, (_m, key: string) => `[${rename(key.trim())}]`)))
    .join('');
}
