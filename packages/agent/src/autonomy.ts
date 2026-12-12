// Autonomy levels (F2.3): how much the agent may do without asking. Pure, so
// both the server and client components can import it.

import { isSensitive, type ChangeItem } from './layout';

export const AUTONOMY_LEVELS = ['SUGGEST', 'ASK_FIRST', 'AUTO_WITH_UNDO', 'SCHEDULED'] as const;
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number];

export const AUTONOMY_INFO: Record<AutonomyLevel, { label: string; description: string }> = {
  SUGGEST: {
    label: 'Suggest',
    description: 'The agent shows what it would change. You make every change yourself.',
  },
  ASK_FIRST: {
    label: 'Ask first',
    description: 'The agent previews each change and waits for you to apply it.',
  },
  AUTO_WITH_UNDO: {
    label: 'Auto with undo',
    description: 'The agent applies safe changes straight away, with one-click undo. It still asks first for the rest.',
  },
  SCHEDULED: {
    label: 'Scheduled',
    description: 'Everything in Auto with undo, plus tasks the agent runs on a schedule.',
  },
};

export function autonomyRank(level: AutonomyLevel): number {
  return AUTONOMY_LEVELS.indexOf(level);
}

export function isAtLeast(level: AutonomyLevel, min: AutonomyLevel): boolean {
  return autonomyRank(level) >= autonomyRank(min);
}

/** The member's own choice, or the organisation default, capped at the maximum. */
export function effectiveAutonomy(params: {
  userLevel: AutonomyLevel | null | undefined;
  orgDefault: AutonomyLevel;
  orgMax: AutonomyLevel;
}): AutonomyLevel {
  const wanted = params.userLevel ?? params.orgDefault;
  return autonomyRank(wanted) > autonomyRank(params.orgMax) ? params.orgMax : wanted;
}

/**
 * Items the agent may apply without asking at this level. New metrics,
 * removed widgets and anything sent outside Koora always wait for review.
 */
export function autoApplyIds(level: AutonomyLevel, items: ChangeItem[]): string[] {
  if (!isAtLeast(level, 'AUTO_WITH_UNDO')) return [];
  return items.filter((i) => !isSensitive(i)).map((i) => i.id);
}

/** Whether a person at this level may apply agent changes at all. */
export function canApplyAtLevel(level: AutonomyLevel): boolean {
  return level !== 'SUGGEST';
}
