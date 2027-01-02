// What counts as unusual (A1). A month is compared only with the months before
// it, so what was found changes only when the data does. Two things must hold:
// the month is well beyond every one of the 12 before it, which takes care of
// peaks that come every year, and a month like it would hardly ever come by
// chance. No AI and no database, so every finding can be checked by hand.

/** Months a month is compared with one by one, and the fewest it needs before it. */
export const COMPARED_MONTHS = 12;
/** What is usual is learned from at most this many months. */
export const LEARNED_MONTHS = 24;
/** Nearer to the former highest or lowest than this share is not worth a word. */
const MIN_CHANGE = 0.15;
/** Two of something in a month is never many. */
const MIN_HIGH_COUNT = 3;
/** However steady the months before were, they say nothing finer than this share of their average. */
const MIN_NOISE = 0.05;

export type Direction = 'high' | 'low';

export interface MonthFigure {
  value: number;
  /** For a count: how many people it could have happened to. Left out when that is not known. */
  people?: number;
}

export interface Verdict {
  direction: Direction;
  /** How likely a month at least this far out is when nothing has changed. The smaller, the more it stands out. */
  chance: number;
  /** The highest of the months compared for a high one, and the lowest for a low one. */
  former: number;
  /** The middle one of the months compared. */
  usual: number;
  /** How many months it was compared with. */
  compared: number;
}

// ── Chances ──────────────────────────────────────────────────────────────────

/** ln Γ(x) for x > 0 (Lanczos). */
function logGamma(x: number): number {
  const c = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const t = x + 6.5;
  const sum = c.reduce((s, v, i) => s + v / (x + i), 0.99999999999980993);
  return 0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(t) - t + Math.log(sum);
}

/** The regularised incomplete beta function: the one sum both chances below come down to. */
export function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // The fraction settles quickly on this side; the other side is its mirror image.
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(a * Math.log(x) + b * Math.log1p(-x) + logGamma(a + b) - logGamma(a) - logGamma(b)) / a;
  const tiny = 1e-300;
  let c = 1;
  let d = 1 / (1 - ((a + b) * x) / (a + 1) || tiny);
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 / (1 + even * d || tiny);
    c = 1 + even / c || tiny;
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 / (1 + odd * d || tiny);
    c = 1 + odd / c || tiny;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-12) break;
  }
  return front * h;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => sum(values) / values.length;

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * The chance of a count this high, or this low. People leave, join and apply
 * one by one, so counts scatter even when nothing changes: by how often it
 * happened per person, by how little a short history says about that, and by
 * how much more the months varied than chance alone would make them.
 */
export function chanceOfCount(before: MonthFigure[], now: MonthFigure, direction: Direction): number {
  const size = (m: MonthFigure) => m.people ?? 1;
  const people = sum(before.map(size));
  if (people <= 0 || size(now) <= 0) return 1;
  const counted = sum(before.map((m) => m.value));
  const rate = counted / people;
  const expected = before.map((m) => rate * size(m));
  const extra = counted > 0 ? (sum(before.map((m, i) => (m.value - expected[i]!) ** 2)) - counted) / sum(expected.map((e) => e * e)) : 0;
  // Half a record more than was seen: "never yet" is not "never".
  const usual = ((counted + 0.5) / people) * size(now);
  const shape = 1 / (Math.max(0, extra) + 1 / (counted + 0.5));
  const share = usual / (usual + shape);
  const x = Math.round(now.value);
  return direction === 'high' ? (x <= 0 ? 1 : incompleteBeta(share, x, shape)) : incompleteBeta(1 - share, shape, x + 1);
}

/** The chance of a measure (an average, a share, a sum) this far from the months before, which scatter around their own average. */
export function chanceOfMeasure(before: number[], now: number, direction: Direction, noise = 0): number {
  const middle = mean(before);
  const scatter = Math.sqrt(sum(before.map((v) => (v - middle) ** 2)) / (before.length - 1));
  const spread = Math.max(scatter, noise, MIN_NOISE * Math.abs(middle));
  const away = (direction === 'high' ? now - middle : middle - now) / (spread * Math.sqrt(1 + 1 / before.length));
  if (!(away > 0)) return 1;
  const free = before.length - 1;
  return 0.5 * incompleteBeta(free / (free + away * away), free / 2, 0.5);
}

// ── Judging a month ──────────────────────────────────────────────────────────

/**
 * "count": records of something that happens, such as people leaving.
 * "sum": an amount that adds up, such as days of leave, where one large record weighs a lot.
 * "level": an average or a share.
 */
export type FigureKind = 'count' | 'sum' | 'level';

/**
 * Judges a month against the ones before it, oldest first. Null when there are
 * too few, or when the month is not beyond all of those compared.
 */
export function judgeMonth(kind: FigureKind, before: MonthFigure[], now: MonthFigure, noise = 0): Verdict | null {
  const learned = before.slice(-LEARNED_MONTHS);
  const compared = before.slice(-COMPARED_MONTHS).map((m) => m.value);
  if (compared.length < COMPARED_MONTHS) return null;
  const [highest, lowest] = [Math.max(...compared), Math.min(...compared)];
  const direction: Direction | null = now.value > highest ? 'high' : now.value < lowest ? 'low' : null;
  if (!direction) return null;
  const former = direction === 'high' ? highest : lowest;
  if (Math.abs(now.value - former) < MIN_CHANGE * Math.abs(former)) return null;
  if (kind === 'count' && direction === 'high' && now.value < MIN_HIGH_COUNT) return null;

  const values = learned.map((m) => m.value);
  // Amounts scatter more the larger they are; their square roots do not.
  const even = kind === 'sum' && now.value >= 0 && values.every((v) => v >= 0) ? Math.sqrt : (v: number) => v;
  const chance = kind === 'count' ? chanceOfCount(learned, now, direction) : chanceOfMeasure(values.map(even), even(now.value), direction, noise);
  return { direction, chance, former, usual: median(compared), compared: compared.length };
}
