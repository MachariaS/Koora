// Scheduled syncs (F2.7): which sources can sync on their own and when they
// run next. Pure, so the web app and the worker agree on the times.

export type SyncFrequency = 'MANUAL' | 'DAILY' | 'WEEKLY';

export interface SyncSchedule {
  frequency: SyncFrequency;
  /** 0 = Sunday … 6 = Saturday; used when weekly. */
  dayOfWeek: number;
  /** Hour of day in UTC, 0–23. */
  hour: number;
}

/** Source kinds with a connector that can pull data on its own. */
export const SYNCABLE_KINDS = ['GREENHOUSE', 'BAMBOOHR', 'GOOGLE_SHEETS', 'AIRTABLE', 'REST_API'] as const;

export function isSyncableKind(kind: string): boolean {
  return (SYNCABLE_KINDS as readonly string[]).includes(kind);
}

/** The first scheduled time strictly after `from`, or null for manual sources. */
export function nextSyncTime(schedule: SyncSchedule, from: Date): Date | null {
  if (schedule.frequency === 'MANUAL') return null;
  const next = new Date(from);
  next.setUTCHours(schedule.hour, 0, 0, 0);
  if (schedule.frequency === 'DAILY') {
    if (next <= from) next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  const ahead = (schedule.dayOfWeek - next.getUTCDay() + 7) % 7;
  next.setUTCDate(next.getUTCDate() + ahead);
  if (next <= from) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}
