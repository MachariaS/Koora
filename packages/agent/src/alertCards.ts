// What each card on a dashboard is followed by (A1), and what muting it mutes.
// Built-in cards are written as the metrics they draw, so they and custom
// cards about the same thing share one number. Pure.

import { CUSTOM_CARD_PRESETS, planWatch, type MetricConfig, type MetricFieldRegistry, type Watch } from '@koora/analytics';
import { cardMetric } from './explain';
import type { WidgetConfig, WidgetInstance } from './widgets';

export type CardPlan =
  | {
      ok: true;
      watches: Watch[];
      /** False for a card that shows where things stand: it is followed through what changes that. */
      direct: boolean;
      /** The breakdowns it shows. */
      groups: string[];
      /** It draws the months side by side. */
      overTime: boolean;
      /**
       * What muting the card mutes: its numbers, for every card that shows
       * them. A card followed through others' numbers mutes only itself and
       * cards like it, so muting headcount still leaves attrition alerts on.
       */
      muteKeys: string[];
    }
  /** Why no alerts can come from it, in words. */
  | { ok: false; reason: string };

const counted = (field: string, more: Partial<MetricConfig> = {}): MetricConfig => ({ field, aggregation: 'count', filters: [], rateFilters: [], ...more });
const headcount = (groupBy?: string) => counted('employee.headcount', groupBy ? { groupBy } : {});
const HIRES = counted('employee.count', { dateField: 'employee.startDate' });
const LEAVERS = counted('employee.count', { dateField: 'employee.endDate' });

/** The built-in cards, as the metrics they draw. */
const BUILT_IN: Record<string, (config: WidgetConfig) => MetricConfig[]> = {
  'kpi-headcount': () => [headcount()],
  'kpi-hires': () => [HIRES],
  'kpi-attrition': () => [LEAVERS],
  'kpi-time-to-fill': () => [{ ...counted('pipelineRole.daysToFill', { dateField: 'pipelineRole.filledAt' }), aggregation: 'average' }],
  'kpi-offer-acceptance': () => [CUSTOM_CARD_PRESETS['offer-acceptance-rate']!.config],
  'chart-headcount-trend': () => [headcount()],
  'chart-department-breakdown': () => [headcount('employee.department')],
  'chart-location-breakdown': () => [headcount('employee.location')],
  'chart-workforce-mix': (config) => [headcount(config.breakdownBy === 'level' ? 'employee.level' : 'employee.employmentType')],
  'chart-pipeline-funnel': () => [counted('application.count')],
  'chart-hires-vs-attrition': () => [HIRES, LEAVERS],
  'chart-headcount-bridge': () => [HIRES, LEAVERS],
  'chart-hires-attrition-rate': () => [HIRES, LEAVERS],
  'chart-retention-cohorts': () => [headcount()],
  'table-recent-hires': () => [HIRES],
  'table-open-roles': () => [counted('pipelineRole.count', { filters: [{ field: 'pipelineRole.status', operator: 'equals', value: 'OPEN' }] })],
};
const MONTHLY = new Set(['chart-headcount-trend', 'chart-hires-vs-attrition', 'chart-headcount-bridge', 'chart-hires-attrition-rate']);

/** What a card is followed by. `fields` comes from watchFields (@koora/analytics). */
export function planCard(widget: Pick<WidgetInstance, 'widgetType' | 'config'>, fields: MetricFieldRegistry): CardPlan {
  const custom = widget.widgetType === 'custom-card';
  const builtIn = BUILT_IN[widget.widgetType];
  if (!custom && !builtIn) return { ok: false, reason: 'Koora no longer has this kind of card.' };
  const configs = custom ? [cardMetric(widget)] : builtIn!(widget.config);

  const watches: Watch[] = [];
  const groups = new Set<string>();
  let direct = true;
  for (const config of configs) {
    const plan = planWatch(config, fields);
    if (!plan.ok) return plan;
    watches.push(...plan.watches);
    plan.groups.forEach((g) => groups.add(g));
    direct &&= plan.direct;
  }
  const keys = watches.map((w) => w.key);
  const groupBy = custom ? configs[0]?.groupBy : undefined;
  return {
    ok: true,
    watches,
    direct,
    groups: [...groups],
    overTime: MONTHLY.has(widget.widgetType) || Boolean(groupBy && fields[groupBy]?.type === 'date'),
    muteKeys: direct ? keys : [`now:${keys.join('+')}`],
  };
}
