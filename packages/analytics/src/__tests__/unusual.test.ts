import { describe, expect, it } from 'vitest';
import { chanceOfCount, chanceOfMeasure, incompleteBeta, judgeMonth, median, type MonthFigure } from '../unusual';

const months = (values: number[], people?: number): MonthFigure[] => values.map((value) => ({ value, ...(people === undefined ? {} : { people }) }));
const same = (n: number, value: number) => Array.from({ length: n }, () => value);
/** The balanced setting. */
const ONE_IN_500 = 1 / 500;

describe('chances', () => {
  it('works out the incomplete beta function', () => {
    expect(incompleteBeta(0.3, 1, 1)).toBeCloseTo(0.3, 12);
    expect(incompleteBeta(0.5, 2, 3)).toBeCloseTo(0.6875, 12);
    expect(incompleteBeta(0.2, 5, 1)).toBeCloseTo(0.2 ** 5, 12);
    // Both sides of the mirror add up to one.
    expect(incompleteBeta(0.9, 4, 7) + incompleteBeta(0.1, 7, 4)).toBeCloseTo(1, 12);
    expect([incompleteBeta(0, 2, 2), incompleteBeta(1, 2, 2)]).toEqual([0, 1]);
  });

  it('counts like the sum of its own terms', () => {
    // 12 months of 14 people with 2 leavers: a rate of 2.5 / 168 for each person, and a shape of 2.5.
    const before = months([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0], 14);
    const [usual, shape] = [(2.5 / 168) * 14, 2.5];
    let chance = 1;
    let term = (shape / (shape + usual)) ** shape;
    for (let k = 0; k < 3; k++) {
      chance -= term;
      term *= ((shape + k) / (k + 1)) * (usual / (shape + usual));
    }
    expect(chanceOfCount(before, { value: 3, people: 14 }, 'high')).toBeCloseTo(chance, 10);
    // At most 2 and at least 3 are all there is.
    expect(chanceOfCount(before, { value: 2, people: 14 }, 'low') + chance).toBeCloseTo(1, 10);
  });

  it('makes the same count less surprising in a larger group, and after months that varied', () => {
    const before = months(same(12, 2), 50);
    const at = (people: number) => chanceOfCount(before, { value: 7, people }, 'high');
    expect(at(100)).toBeGreaterThan(at(50) * 3);
    const bumpy = months([0, 6, 0, 4, 0, 5, 0, 3, 0, 6, 0, 0], 50);
    expect(chanceOfCount(bumpy, { value: 7, people: 50 }, 'high')).toBeGreaterThan(at(50) * 3);
  });

  it('measures how far an average is out by how much it moved before', () => {
    // Student's t with 11 degrees of freedom: 1.796 is passed 5% of the time.
    const before = [9, 11, 9, 11, 9, 11, 9, 11, 9, 11, 9, 11];
    const scatter = Math.sqrt(12 / 11);
    expect(chanceOfMeasure(before, 10 + 1.7959 * scatter * Math.sqrt(13 / 12), 'high')).toBeCloseTo(0.05, 4);
    expect(chanceOfMeasure(before, 9, 'high')).toBe(1);
  });

  it('never takes months that did not move at all as proof that they cannot', () => {
    expect(chanceOfMeasure(same(12, 4), 4.1, 'high')).toBeGreaterThan(0.2);
  });

  it('finds the middle', () => {
    expect([median([3, 1, 2]), median([4, 1, 3, 2])]).toEqual([2, 2.5]);
  });
});

describe('judging a month', () => {
  it('needs a year before it', () => {
    expect(judgeMonth('count', months(same(11, 0), 14), { value: 5, people: 14 })).toBeNull();
    expect(judgeMonth('count', months(same(12, 0), 14), { value: 5, people: 14 })).not.toBeNull();
  });

  it('finds three leavers in a team of 14 that lost one in two years', () => {
    const before = months([...same(10, 0), 1, ...same(13, 0)], 14);
    const verdict = judgeMonth('count', before, { value: 3, people: 14 })!;
    expect(verdict).toMatchObject({ direction: 'high', former: 0, usual: 0, compared: 12 });
    expect(verdict.chance).toBeLessThan(1 / 5000);
    // One or two are never many, whatever came before.
    expect(judgeMonth('count', before, { value: 2, people: 14 })).toBeNull();
  });

  it('leaves three leavers alone in a company that loses two most months', () => {
    const before = months([2, 1, 3, 2, 2, 1, 2, 3, 2, 1, 2, 2], 120);
    expect(judgeMonth('count', before, { value: 3, people: 120 })).toBeNull();
    expect(judgeMonth('count', before, { value: 4, people: 120 })!.chance).toBeGreaterThan(ONE_IN_500);
    expect(judgeMonth('count', before, { value: 9, people: 120 })!.chance).toBeLessThan(ONE_IN_500);
  });

  it('knows a peak that comes every year', () => {
    const year = [20, 22, 19, 21, 90, 20, 18, 22, 21, 19, 20, 21];
    const before = months([...year, ...year.slice(0, 4)]);
    expect(judgeMonth('count', before, { value: 88 })).toBeNull();
    expect(judgeMonth('count', before, { value: 95 })).toBeNull();
  });

  it('calls a month low only when it is below every one of the 12 before it', () => {
    const before = months([40, 44, 39, 42, 41, 45, 38, 43, 40, 42, 41, 39]);
    expect(judgeMonth('count', before, { value: 12 })).toMatchObject({ direction: 'low', former: 38 });
    expect(judgeMonth('count', before, { value: 12 })!.chance).toBeLessThan(ONE_IN_500);
    expect(judgeMonth('count', before, { value: 36 })).toBeNull();
    // Nobody leaving is not below months when nobody left.
    expect(judgeMonth('count', months([1, 0, 2, 1, 0, 1, 1, 0, 2, 1, 0, 1], 60), { value: 0, people: 60 })).toBeNull();
  });

  it('follows growth: a company twice the size hires and loses more', () => {
    const before = Array.from({ length: 12 }, (_, i) => ({ value: 2 + (i % 2), people: 60 + i * 8 }));
    expect(judgeMonth('count', before, { value: 5, people: 156 })!.chance).toBeGreaterThan(ONE_IN_500);
  });

  it('weighs an amount by its size, so one long leave is not an event', () => {
    const before = months([20, 34, 12, 28, 41, 19, 25, 30, 16, 38, 22, 27]);
    expect(judgeMonth('sum', before, { value: 52 })!.chance).toBeGreaterThan(ONE_IN_500);
    expect(judgeMonth('sum', before, { value: 140 })!.chance).toBeLessThan(ONE_IN_500);
  });

  it('takes the size of a share into account', () => {
    const before = months([80, 82, 78, 80, 81, 79, 80, 82, 78, 80, 79, 81]);
    expect(judgeMonth('level', before, { value: 50 })!.chance).toBeLessThan(ONE_IN_500);
    // Five of ten where 80% is usual happens now and then.
    expect(judgeMonth('level', before, { value: 50 }, 12.6)!.chance).toBeGreaterThan(ONE_IN_500);
  });
});
