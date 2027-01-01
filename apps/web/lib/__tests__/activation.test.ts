import { describe, expect, it } from 'vitest';
import { formatDuration, median, msToFirstDashboard, summariseActivation, type OrgActivation } from '../activation';

const HOUR = 3_600_000;
const t0 = new Date('2026-12-20T00:00:00Z').getTime();
const at = (hours: number) => new Date(t0 + hours * HOUR);

function org(id: string, steps: Partial<Record<keyof OrgActivation['reached'], number>>): OrgActivation {
  return {
    organisationId: id,
    name: id,
    reached: Object.fromEntries(Object.entries(steps).map(([k, h]) => [k, at(h!)])),
  };
}

describe('median', () => {
  it('handles empty, odd and even lists', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('summariseActivation', () => {
  it('narrows the cohort step by step and reports drop-off and medians', () => {
    const summary = summariseActivation([
      org('a', { SIGNED_UP: 0, SOURCE_CONNECTED: 1, IMPORT_COMPLETED: 2, DASHBOARD_VIEWED: 3 }),
      org('b', { SIGNED_UP: 0, SOURCE_CONNECTED: 2, IMPORT_COMPLETED: 4, DASHBOARD_VIEWED: 9 }),
      org('c', { SIGNED_UP: 0, SOURCE_CONNECTED: 5 }),
      org('d', { SIGNED_UP: 0 }),
      // Viewed a dashboard without the import step being recorded: not counted past step 1.
      org('e', { SIGNED_UP: 0, DASHBOARD_VIEWED: 1 }),
      // No sign-up time: outside the funnel.
      org('f', { SOURCE_CONNECTED: 1 }),
    ]);

    expect(summary.organisations).toBe(5);
    expect(summary.steps.map((s) => [s.step, s.reached, s.droppedOff])).toEqual([
      ['SIGNED_UP', 5, 0],
      ['SOURCE_CONNECTED', 3, 2],
      ['IMPORT_COMPLETED', 2, 1],
      ['DASHBOARD_VIEWED', 2, 0],
    ]);
    expect(summary.steps[0]!.conversion).toBeNull();
    expect(summary.steps[1]!.conversion).toBeCloseTo(3 / 5);
    expect(summary.steps[2]!.conversion).toBeCloseTo(2 / 3);
    expect(summary.steps[1]!.medianMsFromSignUp).toBe(2 * HOUR);
    expect(summary.medianMsToFirstDashboard).toBe(6 * HOUR);
    expect([summary.timed, summary.withinTarget]).toEqual([2, 0]);
  });

  it('counts who reached a first dashboard within 10 minutes (F6)', () => {
    const all = { SIGNED_UP: 0, SOURCE_CONNECTED: 0.05, IMPORT_COMPLETED: 0.1 };
    const summary = summariseActivation([
      org('quick', { ...all, DASHBOARD_VIEWED: 8 / 60 }),
      org('on the dot', { ...all, DASHBOARD_VIEWED: 10 / 60 }),
      org('slow', { ...all, DASHBOARD_VIEWED: 30 }),
      org('not yet', all),
    ]);
    expect([summary.timed, summary.withinTarget]).toEqual([3, 2]);
  });

  it('does not time organisations from before dashboard views were recorded', () => {
    const old: OrgActivation = {
      organisationId: 'old',
      name: 'old',
      reached: { SIGNED_UP: new Date('2026-11-01T00:00:00Z'), SOURCE_CONNECTED: at(0), IMPORT_COMPLETED: at(0), DASHBOARD_VIEWED: at(0) },
    };
    expect(msToFirstDashboard(old.reached)).toBeNull();
    const summary = summariseActivation([old, org('new', { SIGNED_UP: 0, SOURCE_CONNECTED: 1, IMPORT_COMPLETED: 1, DASHBOARD_VIEWED: 2 })]);
    expect(summary.steps.at(-1)).toMatchObject({ reached: 2, medianMsFromSignUp: 2 * HOUR });
    expect([summary.medianMsToFirstDashboard, summary.timed]).toEqual([2 * HOUR, 1]);
  });

  it('copes with no organisations', () => {
    const summary = summariseActivation([]);
    expect(summary.organisations).toBe(0);
    expect(summary.medianMsToFirstDashboard).toBeNull();
    expect(summary.steps[1]).toMatchObject({ reached: 0, conversion: 0, droppedOff: 0 });
  });
});

describe('formatDuration', () => {
  it('picks a readable unit', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(30_000)).toBe('under a minute');
    expect(formatDuration(25 * 60_000)).toBe('25 min');
    expect(formatDuration(5 * HOUR)).toBe('5 h');
    expect(formatDuration(72 * HOUR)).toBe('3 days');
  });
});
