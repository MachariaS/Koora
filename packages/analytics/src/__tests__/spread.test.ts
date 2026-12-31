import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { FULL_ACCESS, MEMBER_ACCESS, PAY_SPREAD_ERROR, executeMetric } from '..';
import { boxes, histogram, isPayField, niceStep, quantile, scatter, spreadsFor } from '../spread';
import { daysAgo } from './fixtures';

const times = (n: number, value: number) => Array.from({ length: n }, () => value);

describe('histogram', () => {
  it('shows nothing under five records', () => {
    expect(histogram([1, 2, 3, 4])).toEqual([]);
  });

  it('gives whole-number scales a column each, and keeps every record', () => {
    const bins = histogram([...times(6, 1), ...times(8, 2), ...times(7, 3)]);
    expect(bins).toEqual([
      { from: 1, to: 1, count: 6 },
      { from: 2, to: 2, count: 8 },
      { from: 3, to: 3, count: 7 },
    ]);
  });

  it('joins an outlier to its neighbours instead of pointing at one person', () => {
    const bins = histogram([...times(20, 12), ...times(20, 22), ...times(10, 31), 400]);
    expect(bins.at(-1)!.count).toBeGreaterThanOrEqual(5);
    expect(bins.reduce((sum, b) => sum + (b.count ?? 0), 0)).toBe(51);
  });

  it('never leaves one small column to be worked out from the rest', () => {
    const bins = histogram([...times(10, 1), ...times(2, 2), ...times(9, 3), ...times(12, 4), ...times(10, 5)]);
    expect(bins.map((b) => b.count)).toEqual([10, null, null, 12, 10]);
  });

  it('handles everyone having the same value', () => {
    expect(histogram(times(9, 4))).toEqual([{ from: 4, to: 4, count: 9 }]);
  });
});

describe('boxes', () => {
  it('hides small groups and sends no lowest or highest value', () => {
    const { boxes: drawn, hiddenGroups } = boxes(new Map([['A', [1, 2, 3, 4, 5, 6, 7, 8, 9, 1000]], ['B', [5, 5, 5, 5]]]));
    expect(hiddenGroups).toBe(1);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({ label: 'A', n: 10, median: 5.5, q1: 3.25, q3: 7.75 });
    expect(JSON.stringify(drawn)).not.toContain('1000');
  });

  it('interpolates quantiles', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });
});

describe('scatter', () => {
  it('needs five pairs, and ten for a correlation', () => {
    const line = (n: number) => Array.from({ length: n }, (_, i) => [i, i * 2] as const);
    expect(scatter(line(4))).toEqual({});
    expect(scatter(line(5)).points).toHaveLength(5);
    expect(scatter(line(5)).correlation).toBeUndefined();
    expect(scatter(line(10)).correlation).toBe(1);
  });

  it('rounds the dots', () => {
    const { points } = scatter([[0, 0], [100, 100], [50.123, 50.123], [50.4, 50.4], [20, 20]]);
    expect(points).toContainEqual({ x: 50, y: 50, n: 2 });
  });
});

describe('who may see a spread', () => {
  const field = (label: string, more = {}) => ({ label, ...more });
  const fields = {
    rating: field('Rating'),
    salary: field('Monthly salary'),
    band: field('Cost index', { calc: { reads: ['salary'] } }),
  };
  const kinds = (config: Record<string, string>, restricted: boolean) => spreadsFor({ aggregation: 'average', ...config } as never, fields, { restricted });

  it('knows pay by its label, format, restriction or formula', () => {
    expect(isPayField(fields.salary, fields)).toBe(true);
    expect(isPayField(fields.band, fields)).toBe(true);
    expect(isPayField(field('Fee', { format: 'currency' }), fields)).toBe(true);
    expect(isPayField(fields.rating, fields)).toBe(false);
  });

  it('keeps pay from Members on either axis', () => {
    expect(kinds({ field: 'salary' }, false)).toEqual([]);
    expect(kinds({ field: 'salary' }, true)).toEqual(['histogram', 'box']);
    expect(kinds({ field: 'rating', compareWith: 'salary' }, false)).toEqual(['histogram', 'box']);
    expect(kinds({ field: 'rating', compareWith: 'salary' }, true)).toEqual(['histogram', 'box', 'scatter']);
    expect(kinds({ field: 'rating', aggregation: 'count' }, true)).toEqual([]);
  });

  it('steps by round numbers', () => {
    expect([0.03, 1, 3, 70].map(niceStep)).toEqual([0.05, 1, 5, 100]);
  });
});

describe.skipIf(!hasTestDatabase)('spread of a metric', () => {
  let orgId: string;
  beforeAll(async () => {
    orgId = (await createTestOrg(prisma, 'Spread Org')).id;
    await prisma.employee.createMany({
      data: [
        ...Array.from({ length: 12 }, (_, i) => ({ organisationId: orgId, fullName: `Secret Name ${i}`, department: 'Engineering', startDate: daysAgo(365 * (1 + (i % 4))) })),
        ...Array.from({ length: 3 }, (_, i) => ({ organisationId: orgId, fullName: `Few ${i}`, department: 'Legal', startDate: daysAgo(4000) })),
      ],
    });
  });
  afterAll(async () => {
    if (orgId) await deleteTestOrg(prisma, orgId);
  });
  const tenure = { field: 'employee.tenureYears', aggregation: 'average' };
  const pay = { field: 'offer.baseSalary', aggregation: 'average' };

  it('sends a spread only when asked, with no names', async () => {
    const plain = await executeMetric(orgId, tenure, undefined, MEMBER_ACCESS);
    expect(plain.canSpread).toEqual(['histogram', 'box']);
    expect(plain.spread).toBeUndefined();
    const r = await executeMetric(orgId, tenure, undefined, MEMBER_ACCESS, undefined, 'histogram');
    expect(r.spread).toMatchObject({ kind: 'histogram', count: 15 });
    expect(r.value).toBe(plain.value);
    expect(JSON.stringify(r)).not.toContain('Secret');
  });

  it('hides a small department from a box plot', async () => {
    const r = await executeMetric(orgId, { ...tenure, groupBy: 'employee.department' }, undefined, MEMBER_ACCESS, undefined, 'box');
    expect(r.spread!.boxes!.map((b) => b.label)).toEqual(['Engineering']);
    expect(r.spread!.hiddenGroups).toBe(1);
  });

  it('says when a filter leaves too few', async () => {
    const r = await executeMetric(orgId, tenure, undefined, MEMBER_ACCESS, { departments: ['Legal'], filters: [] }, 'histogram');
    expect(r.spread).toMatchObject({ tooFew: true, count: 3, bins: [] });
  });

  it('refuses pay to Members and an unfit second number to anyone', async () => {
    expect((await executeMetric(orgId, pay, undefined, MEMBER_ACCESS, undefined, 'histogram')).error).toBeTruthy();
    expect((await executeMetric(orgId, pay, undefined, FULL_ACCESS, undefined, 'histogram')).error).toBeUndefined();
    expect((await executeMetric(orgId, { ...tenure, compareWith: 'offer.baseSalary' }, undefined, FULL_ACCESS)).error).toContain('compareWith');
    expect(PAY_SPREAD_ERROR).toContain('Owners and Admins');
  });
});
