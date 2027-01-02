import type { AlertView } from '@koora/agent';
import { filtersToQuery, monthsInRange, withFilter, type FilterValues } from '@/lib/widgets/query';

/** The last day of a month written as YYYY-MM. */
function lastDay(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year!, m!, 0)).toISOString().slice(0, 10);
}

/**
 * Opens a card as an alert saw it (A1): the dashboard shows the alert's month
 * and group, and the card glows. A chart that draws months side by side gets
 * the year before as well.
 */
export function alertCardHref(alert: Pick<AlertView, 'months' | 'filter'>, card: Pick<AlertView['cards'][number], 'layoutId' | 'widgetId' | 'overTime'>): string {
  const month = alert.months.at(-1)!.month;
  const from = `${card.overTime ? alert.months[0]!.month : month}-01`;
  const to = lastDay(month);
  const dates: FilterValues = { preset: 'custom', from, to, departments: [], months: monthsInRange(from, to) };
  const query = filtersToQuery(alert.filter ? withFilter(dates, alert.filter.key, [alert.filter.value]) : dates);
  query.set('layout', card.layoutId);
  query.set('card', card.widgetId);
  return `/dashboard?${query.toString()}`;
}
