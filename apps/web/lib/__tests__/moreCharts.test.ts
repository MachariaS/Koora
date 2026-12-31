import { describe, expect, it } from 'vitest';
import { gaugeMax, heatShade } from '@/components/dashboard/MoreCharts';

describe('gauge scale', () => {
  it('ends percentages at 100 and other numbers on a round value above both the number and the target', () => {
    expect(gaugeMax(42, 80, 'percent')).toBe(100);
    expect(gaugeMax(48, 60, 'number')).toBe(100);
    expect(gaugeMax(130, 60, 'percent')).toBe(200);
    expect(gaugeMax(0, 0, 'number')).toBe(1);
    expect(gaugeMax(7, 5, 'number')).toBeGreaterThanOrEqual(8.4);
  });
});

describe('heatmap shading', () => {
  it('runs from the smallest value to the largest, and leaves empty cells unshaded', () => {
    expect(heatShade(0, 0, 10)).toBe(0);
    expect(heatShade(5, 0, 10)).toBe(0.5);
    expect(heatShade(10, 0, 10)).toBe(1);
    expect(heatShade(null, 0, 10)).toBeNull();
    expect(heatShade(3, 3, 3)).toBe(1);
  });
});
