import { describe, expect, it } from 'vitest';
import { afterLayoutChange, stackedLayout } from '@/components/dashboard/DashboardCanvas';
import type { WidgetInstance } from '@/lib/widgets/registry';

const widgets: WidgetInstance[] = [
  { id: 'a', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} },
  { id: 'b', widgetType: 'kpi-hires', x: 3, y: 0, w: 3, h: 2, config: {} },
  { id: 'c', widgetType: 'custom-card', x: 6, y: 0, w: 6, h: 4, config: {} },
];

describe('a dashboard opened on a phone (F2)', () => {
  it('draws cards stacked but leaves the saved layout the very same', () => {
    const phone = stackedLayout(widgets);
    expect(phone.find((p) => p.i === 'c')).toMatchObject({ x: 0, w: 12 });
    expect(afterLayoutChange(widgets, phone, false)).toBe(widgets);
  });

  it('saves positions only from someone editing', () => {
    const moved = [{ i: 'a', x: 6, y: 4, w: 4, h: 3 }];
    expect(afterLayoutChange(widgets, moved, true)[0]).toMatchObject({ id: 'a', x: 6, y: 4, w: 4, h: 3 });
    expect(afterLayoutChange(widgets, moved, true)[1]).toBe(widgets[1]);
  });
});
