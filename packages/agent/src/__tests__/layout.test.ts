import { describe, it, expect } from 'vitest';
import {
  applyLayoutItems,
  buildPreview,
  describeItem,
  diffLayouts,
  findSlot,
  invertLayoutItems,
  isSensitive,
  reflow,
  summariseItems,
  type ChangeItem,
} from '../layout';
import type { WidgetInstance } from '../widgets';
import { toJsonSchema } from '../jsonSchema';
import { z } from 'zod';

const w = (id: string, over: Partial<WidgetInstance> = {}): WidgetInstance => ({
  id,
  widgetType: 'kpi-headcount',
  x: 0,
  y: 0,
  w: 3,
  h: 2,
  config: {},
  ...over,
});

describe('diffLayouts', () => {
  it('finds added, changed and removed widgets', () => {
    const before = { widgets: [w('a'), w('b', { x: 3 }), w('c', { x: 6 })] };
    const after = { widgets: [w('a'), w('b', { x: 3, config: { dateRange: '90d' } }), w('d', { x: 9 })] };
    const items = diffLayouts(before, after);
    expect(items.map((i) => i.id)).toEqual(['update:b', 'add:d', 'remove:c']);
  });

  it('ignores key order and undefined values in config', () => {
    const before = { widgets: [w('a', { config: { title: 'x', dateRange: '30d' } })] };
    const after = { widgets: [w('a', { config: { dateRange: '30d', title: 'x', limit: undefined } })] };
    expect(diffLayouts(before, after)).toEqual([]);
  });
});

describe('applyLayoutItems / invertLayoutItems', () => {
  const before = { widgets: [w('a'), w('b', { x: 3 })] };
  const after = { widgets: [w('a', { w: 6 }), w('c', { x: 6 })] };
  const items = diffLayouts(before, after);

  it('applying the diff reproduces the target', () => {
    const result = applyLayoutItems(before, items);
    expect(diffLayouts(after, result)).toEqual([]);
  });

  it('applying the inverse restores the original', () => {
    const restored = applyLayoutItems(applyLayoutItems(before, items), invertLayoutItems(items));
    expect(diffLayouts(before, restored)).toEqual([]);
  });

  it('applies a subset of the items', () => {
    const onlyAdd = items.filter((i) => i.kind === 'add');
    const result = applyLayoutItems(before, onlyAdd);
    expect(result.widgets.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });

  it('undo still works after the person edits other widgets', () => {
    const applied = applyLayoutItems(before, items);
    const edited = { widgets: [...applied.widgets, w('z', { y: 9 })] };
    const undone = applyLayoutItems(edited, invertLayoutItems(items));
    expect(undone.widgets.map((x) => x.id).sort()).toEqual(['a', 'b', 'z']);
  });

  it('skips items whose widget is gone', () => {
    const result = applyLayoutItems({ widgets: [] }, [{ id: 'remove:q', kind: 'remove', widget: w('q') }]);
    expect(result.widgets).toEqual([]);
  });
});

describe('placement', () => {
  it('finds the first free slot', () => {
    expect(findSlot([w('a'), w('b', { x: 3 })], 3, 2)).toEqual({ x: 6, y: 0 });
    expect(findSlot([w('a', { w: 12 })], 6, 4)).toEqual({ x: 0, y: 2 });
  });

  it('reflows widgets in order', () => {
    const placed = reflow([w('a', { w: 6 }), w('b', { w: 6 }), w('c', { w: 12, h: 4 })]);
    expect(placed.map((p) => [p.id, p.x, p.y])).toEqual([['a', 0, 0], ['b', 6, 0], ['c', 0, 2]]);
  });
});

describe('items', () => {
  const metric: ChangeItem = {
    id: 'm1',
    kind: 'propose_metric',
    metric: { name: 'X', description: 'd', config: { field: 'employee.count', aggregation: 'count', filters: [], rateFilters: [] }, fieldsUsed: [] },
  };

  it('marks removals, metrics and reports as sensitive', () => {
    expect(isSensitive({ id: 'r', kind: 'remove', widget: w('a') })).toBe(true);
    expect(isSensitive(metric)).toBe(true);
    expect(isSensitive({ id: 's', kind: 'schedule_report', report: { dayOfWeek: 1, recipients: ['a@b.c'] } })).toBe(true);
    expect(isSensitive({ id: 'a', kind: 'add', widget: w('a') })).toBe(false);
  });

  it('describes and summarises', () => {
    expect(describeItem({ id: 'a', kind: 'add', widget: w('a') })).toBe('Add "Total Headcount"');
    expect(summariseItems([{ id: 'a', kind: 'add', widget: w('a') }, metric])).toBe('1 added, 1 other');
  });
});

describe('toJsonSchema', () => {
  it('converts objects, enums, arrays and optional fields', () => {
    const schema = z.object({
      name: z.string().describe('Name'),
      day: z.enum(['mon', 'tue']),
      tags: z.array(z.string()).optional(),
      n: z.number().int().default(1),
    });
    expect(toJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name' },
        day: { type: 'string', enum: ['mon', 'tue'] },
        tags: { type: 'array', items: { type: 'string' } },
        n: { type: 'integer' },
      },
      required: ['name', 'day'],
    });
  });
});

describe('buildPreview', () => {
  const a = { id: 'a', widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} };
  const b = { id: 'b', widgetType: 'kpi-attrition', x: 3, y: 0, w: 3, h: 2, config: {} };
  const c = { id: 'c', widgetType: 'kpi-hires', x: 6, y: 0, w: 3, h: 2, config: {} };
  const items = diffLayouts({ widgets: [a, b] }, { widgets: [{ ...a, config: { title: 'People' } }, c] });

  it('marks added, changed and removed widgets for the selected items', () => {
    const { widgets, badges } = buildPreview({ widgets: [a, b] }, items, items.map((i) => i.id));
    expect(widgets.map((w) => w.id)).toEqual(['a', 'b', 'c']);
    expect(widgets[0]!.config).toEqual({ title: 'People' });
    expect(badges).toEqual({ a: 'changed', b: 'removed', c: 'added' });
  });

  it('leaves unselected items out', () => {
    const { widgets, badges } = buildPreview({ widgets: [a, b] }, items, ['add:c']);
    expect(widgets.map((w) => w.id)).toEqual(['a', 'b', 'c']);
    expect(widgets[0]!.config).toEqual({});
    expect(badges).toEqual({ c: 'added' });
  });
});
