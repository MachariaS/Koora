import { describe, expect, it } from 'vitest';
import { autoApplyIds, canApplyAtLevel, effectiveAutonomy, isAtLeast } from '../autonomy';
import type { ChangeItem } from '../layout';
import type { WidgetInstance } from '../widgets';

const w = (id: string): WidgetInstance => ({ id, widgetType: 'kpi-headcount', x: 0, y: 0, w: 3, h: 2, config: {} });

const items: ChangeItem[] = [
  { id: 'add:a', kind: 'add', widget: w('a') },
  { id: 'update:b', kind: 'update', before: w('b'), after: { ...w('b'), x: 3 } },
  { id: 'remove:c', kind: 'remove', widget: w('c') },
  {
    id: 'metric:m',
    kind: 'propose_metric',
    metric: { name: 'M', description: 'd', config: { field: 'employee.count', aggregation: 'count' }, fieldsUsed: [] },
  } as unknown as ChangeItem,
  { id: 'report:r', kind: 'schedule_report', report: { dayOfWeek: 1, recipients: ['a@b.c'] } },
];

describe('effectiveAutonomy', () => {
  it('uses the member choice, else the org default', () => {
    expect(effectiveAutonomy({ userLevel: 'SUGGEST', orgDefault: 'ASK_FIRST', orgMax: 'SCHEDULED' })).toBe('SUGGEST');
    expect(effectiveAutonomy({ userLevel: null, orgDefault: 'AUTO_WITH_UNDO', orgMax: 'SCHEDULED' })).toBe(
      'AUTO_WITH_UNDO',
    );
  });

  it('caps both at the org maximum', () => {
    expect(effectiveAutonomy({ userLevel: 'SCHEDULED', orgDefault: 'ASK_FIRST', orgMax: 'ASK_FIRST' })).toBe('ASK_FIRST');
    expect(effectiveAutonomy({ userLevel: undefined, orgDefault: 'SCHEDULED', orgMax: 'SUGGEST' })).toBe('SUGGEST');
  });

  it('orders the levels', () => {
    expect(isAtLeast('SCHEDULED', 'AUTO_WITH_UNDO')).toBe(true);
    expect(isAtLeast('ASK_FIRST', 'AUTO_WITH_UNDO')).toBe(false);
  });
});

describe('autoApplyIds', () => {
  it('applies nothing below Auto with undo', () => {
    expect(autoApplyIds('SUGGEST', items)).toEqual([]);
    expect(autoApplyIds('ASK_FIRST', items)).toEqual([]);
  });

  it('never auto-applies removals, metrics or outbound reports', () => {
    expect(autoApplyIds('AUTO_WITH_UNDO', items)).toEqual(['add:a', 'update:b']);
    expect(autoApplyIds('SCHEDULED', items)).toEqual(['add:a', 'update:b']);
  });

  it('only Suggest blocks applying', () => {
    expect(canApplyAtLevel('SUGGEST')).toBe(false);
    expect(canApplyAtLevel('ASK_FIRST')).toBe(true);
  });
});
