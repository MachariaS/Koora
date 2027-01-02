import { describe, expect, it } from 'vitest';
import type { AlertView } from '@koora/agent';
import { alertCardHref } from '../alertLinks';
import { filtersFromQuery } from '../widgets/query';

const months = (last: string, n = 13): AlertView['months'] => {
  const [y, m] = last.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => ({ month: new Date(Date.UTC(y!, m! - n + i, 1)).toISOString().slice(0, 7), value: i }));
};
const card = { layoutId: 'l1', widgetId: 'w1', overTime: false };
/** The dashboard as the link opens it. */
function opened(href: string) {
  const query = new URL(href, 'http://localhost').searchParams;
  const all = Object.fromEntries([...new Set(query.keys())].map((k) => [k, query.getAll(k).length > 1 ? query.getAll(k) : query.get(k)!]));
  return { layout: all.layout, card: all.card, filters: filtersFromQuery(all) };
}

describe('the link from an alert to a card (A1)', () => {
  it('opens the month and the department of the alert', () => {
    const href = alertCardHref({ months: months('2026-12'), filter: { key: 'department', value: 'Research & Development' } }, card);
    expect(opened(href)).toEqual({
      layout: 'l1',
      card: 'w1',
      filters: { preset: 'custom', from: '2026-12-01', to: '2026-12-31', departments: ['Research & Development'], months: 1 },
    });
  });

  it('opens the year before as well for a chart over time', () => {
    const { filters } = opened(alertCardHref({ months: months('2028-02'), filter: null }, { ...card, overTime: true }));
    expect(filters).toEqual({ preset: 'custom', from: '2027-02-01', to: '2028-02-29', departments: [], months: 13 });
  });

  it('filters by any other field', () => {
    const { filters } = opened(alertCardHref({ months: months('2026-11'), filter: { key: 'employee.location', value: 'Nairobi: Westlands' } }, card));
    expect(filters.filters).toEqual([{ field: 'employee.location', values: ['Nairobi: Westlands'] }]);
    expect(filters.to).toBe('2026-11-30');
  });
});
