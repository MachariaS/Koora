// Targets (D2.6): the number a card should reach, and whether it has. Kept on
// the card, apart from its metric, so a card can have a target and still be
// compared with the previous period. No database access, so client components
// may import it as '@koora/agent/target'.

import type { MetricResult } from '@koora/analytics';
import { z } from 'zod';

export const targetSchema = z.object({
  value: z.number().finite().describe('In the unit the card shows, e.g. 30 for 30 days or 80 for 80%'),
  better: z.enum(['higher', 'lower']).describe('higher: the target or more is good (hires). lower: the target or less is good (attrition, days to fill)'),
});
export type Target = z.infer<typeof targetSchema>;

/** Which way is good for the built-in number cards. */
const LOWER_IS_BETTER: readonly string[] = ['kpi-attrition', 'kpi-time-to-fill'];
export const usualDirection = (widgetType: string): Target['better'] => (LOWER_IS_BETTER.includes(widgetType) ? 'lower' : 'higher');

/** The widgets that can have a target: single numbers and custom cards. */
export const takesTarget = (widgetType: string): boolean => widgetType.startsWith('kpi-') || widgetType === 'custom-card';

/** A saved target, or undefined when there is none or it cannot be read. */
export function readTarget(raw: unknown): Target | undefined {
  const parsed = targetSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export const meetsTarget = (value: number, target: Target): boolean =>
  target.better === 'lower' ? value <= target.value : value >= target.value;

export interface TargetStatus {
  /** Whether the card's own number meets the target. Left out when it cannot be judged. */
  met?: boolean;
  /** How many of the breakdown's values meet it. */
  groups?: { met: number; of: number };
}

/**
 * Judges a card against its target. With a breakdown the target is for each
 * group, so a total of them all is judged only when it is on the same scale,
 * as an average or a rate is. `values` are the marks the target applies to
 * when they are not the breakdown's own, as in side-by-side columns. Pure.
 */
export function targetStatus(
  result: Pick<MetricResult, 'value' | 'breakdown' | 'sameScale' | 'noData'>,
  target: Target,
  values: number[] = (result.breakdown ?? []).map((b) => b.value),
): TargetStatus {
  if (result.value === null || result.noData) return {};
  const single = !result.breakdown || result.sameScale === true;
  return {
    ...(single ? { met: meetsTarget(result.value, target) } : {}),
    ...(values.length ? { groups: { met: values.filter((v) => meetsTarget(v, target)).length, of: values.length } } : {}),
  };
}
