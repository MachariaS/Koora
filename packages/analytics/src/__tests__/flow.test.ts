import { describe, expect, it } from 'vitest';
import { MIN_GROUP_SIZE, chooseCohorts, headcountFlow, retentionCohorts } from '../flow';

const d = (iso: string) => new Date(`${iso}T12:00:00`);
const person = (start: string | null, end: string | null = null) => ({ startDate: start ? d(start) : null, endDate: end ? d(end) : null });

describe('headcount flow', () => {
  const people = [
    person('2025-01-10'),
    person('2025-06-01', '2026-02-15'),
    person('2026-01-20'),
    person('2026-02-03', '2026-02-20'), // hired and gone in the same month
    person('2026-03-05'),
    person(null, '2026-02-10'), // no start date: never counted
  ];
  const flow = headcountFlow(people, 3, d('2026-03-20'));

  it('runs month by month from the level before to the level after', () => {
    expect(flow.map((m) => m.month)).toEqual(['Jan 2026', 'Feb 2026', 'Mar 2026']);
    expect(flow.map((m) => [m.start, m.hires, m.leavers, m.end])).toEqual([
      [2, 1, 0, 3],
      [3, 1, 2, 2],
      [2, 1, 0, 3],
    ]);
  });

  it('always adds up, and each month starts where the last one ended', () => {
    for (const m of flow) expect(m.start + m.hires - m.leavers).toBe(m.end);
    for (let i = 1; i < flow.length; i++) expect(flow[i]!.start).toBe(flow[i - 1]!.end);
  });

  it('gives attrition against the average headcount, and none when nobody was employed', () => {
    expect(flow[1]!.attritionRate).toBe(80);
    expect(flow[0]!.attritionRate).toBe(0);
    expect(headcountFlow([], 1, d('2026-03-20'))[0]!.attritionRate).toBeNull();
  });
});

describe('retention cohorts', () => {
  const today = d('2026-05-10');
  const q1 = Array.from({ length: 6 }, (_, i) => person(`2026-01-${10 + i}`, i < 2 ? '2026-04-20' : i === 2 ? '2026-03-01' : null));
  const q2 = [person('2026-04-02'), person('2026-04-03')];

  it('follows each quarter’s hires to today', () => {
    const [first, second] = retentionCohorts([...q1, ...q2], 2, today);
    expect(first).toEqual({ label: 'Q1 2026', size: 6, retained: [83, 50], hidden: false });
    expect(second).toMatchObject({ label: 'Q2 2026', size: 2, hidden: true });
  });

  it('never shows a share for a group smaller than the smallest group size', () => {
    const [, small] = retentionCohorts([...q1, ...q2], 2, today);
    expect(small!.size).toBeLessThan(MIN_GROUP_SIZE);
    expect(small!.retained.every((v) => v === null)).toBe(true);
  });

  it('uses years when most quarters are too small to show', () => {
    expect(chooseCohorts([...q1, ...Array.from({ length: 5 }, () => person('2026-04-05'))], today).unit).toBe('quarter');
    const sparse = [person('2024-02-01'), person('2024-07-01', '2025-03-01'), person('2024-11-01'), person('2025-01-01'), person('2024-05-05')];
    const { unit, cohorts } = chooseCohorts(sparse, today);
    expect(unit).toBe('year');
    expect(cohorts.map((c) => c.label)).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(cohorts[2]).toEqual({ label: '2024', size: 4, retained: [null, null, null], hidden: true });
  });
});
