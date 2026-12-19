import { describe, expect, it } from 'vitest';
import { meetsTarget, readTarget, takesTarget, targetStatus, usualDirection } from '../target';

const atMost30 = { value: 30, better: 'lower' } as const;
const atLeast3 = { value: 3, better: 'higher' } as const;
const teams = [{ label: 'Sales', value: 5 }, { label: 'Support', value: 3 }, { label: 'Legal', value: 1 }];

describe('targets', () => {
  it('counts reaching the target exactly as meeting it', () => {
    expect([29, 30, 31].map((v) => meetsTarget(v, atMost30))).toEqual([true, true, false]);
    expect([2, 3, 4].map((v) => meetsTarget(v, atLeast3))).toEqual([false, true, true]);
  });

  it('judges a single number, but not one with no records behind it', () => {
    expect(targetStatus({ value: 24 }, atMost30)).toEqual({ met: true });
    expect(targetStatus({ value: 0 }, atLeast3)).toEqual({ met: false });
    expect(targetStatus({ value: 0, noData: true }, atMost30)).toEqual({});
    expect(targetStatus({ value: null }, atMost30)).toEqual({});
  });

  it('judges each group, and the total only when it is on the same scale', () => {
    // 9 hires in all says nothing about a target of 3 per team.
    expect(targetStatus({ value: 9, breakdown: teams }, atLeast3)).toEqual({ groups: { met: 2, of: 3 } });
    expect(targetStatus({ value: 3, breakdown: teams, sameScale: true }, atLeast3)).toEqual({ met: true, groups: { met: 2, of: 3 } });
    expect(targetStatus({ value: 9, breakdown: teams }, atLeast3, [1, 2, 3, 3])).toEqual({ groups: { met: 2, of: 4 } });
  });

  it('reads saved targets safely and knows where they belong', () => {
    expect(readTarget({ value: 30, better: 'lower' })).toEqual(atMost30);
    for (const bad of [undefined, null, { value: '30', better: 'lower' }, { value: 30 }, { value: Infinity, better: 'lower' }]) expect(readTarget(bad)).toBeUndefined();
    expect(usualDirection('kpi-attrition')).toBe('lower');
    expect(usualDirection('kpi-hires')).toBe('higher');
    expect(['kpi-hires', 'custom-card', 'chart-headcount-trend'].map(takesTarget)).toEqual([true, true, false]);
  });
});
