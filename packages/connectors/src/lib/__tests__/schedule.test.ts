import { describe, expect, it } from 'vitest';
import { isSyncableKind, nextSyncTime } from '../schedule';

// Wednesday 13 May 2026, 10:30 UTC.
const from = new Date('2026-05-13T10:30:00Z');

describe('nextSyncTime', () => {
  it('is null for manual sources', () => {
    expect(nextSyncTime({ frequency: 'MANUAL', dayOfWeek: 1, hour: 2 }, from)).toBeNull();
  });

  it('runs daily later today, or tomorrow once the hour has passed', () => {
    expect(nextSyncTime({ frequency: 'DAILY', dayOfWeek: 0, hour: 14 }, from)?.toISOString()).toBe('2026-05-13T14:00:00.000Z');
    expect(nextSyncTime({ frequency: 'DAILY', dayOfWeek: 0, hour: 2 }, from)?.toISOString()).toBe('2026-05-14T02:00:00.000Z');
  });

  it('runs weekly on the chosen day, a full week ahead when that time has passed', () => {
    expect(nextSyncTime({ frequency: 'WEEKLY', dayOfWeek: 1, hour: 2 }, from)?.toISOString()).toBe('2026-05-18T02:00:00.000Z');
    expect(nextSyncTime({ frequency: 'WEEKLY', dayOfWeek: 3, hour: 14 }, from)?.toISOString()).toBe('2026-05-13T14:00:00.000Z');
    expect(nextSyncTime({ frequency: 'WEEKLY', dayOfWeek: 3, hour: 10 }, from)?.toISOString()).toBe('2026-05-20T10:00:00.000Z');
  });

  it('is strictly after the run that just happened', () => {
    const at = new Date('2026-05-13T02:00:00Z');
    expect(nextSyncTime({ frequency: 'DAILY', dayOfWeek: 0, hour: 2 }, at)?.toISOString()).toBe('2026-05-14T02:00:00.000Z');
  });
});

describe('isSyncableKind', () => {
  it('allows connector sources only', () => {
    expect(isSyncableKind('AIRTABLE')).toBe(true);
    expect(isSyncableKind('CSV')).toBe(false);
  });
});
