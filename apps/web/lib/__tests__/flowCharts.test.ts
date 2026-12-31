import { describe, expect, it } from 'vitest';
import { bridgeSteps } from '@/components/analytics/FlowCharts';

describe('headcount bridge', () => {
  const months = [
    { month: 'Jan 2026', start: 40, hires: 5, leavers: 2, end: 43, attritionRate: 4.8 },
    { month: 'Feb 2026', start: 43, hires: 1, leavers: 4, end: 40, attritionRate: 9.6 },
  ];

  it('starts and ends on the levels, with each month floating between them', () => {
    const steps = bridgeSteps(months);
    expect(steps.map((s) => [s.label, s.base, s.size, s.kind, s.text])).toEqual([
      ['Start', 0, 40, 'level', '40'],
      ['Jan ’26', 40, 3, 'up', '+3'],
      ['Feb ’26', 40, 3, 'down', '−3'],
      ['End', 0, 40, 'level', '40'],
    ]);
  });

  it('draws nothing without months', () => {
    expect(bridgeSteps([])).toEqual([]);
  });
});
