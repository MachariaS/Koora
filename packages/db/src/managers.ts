// Linking people to their managers from a spreadsheet's Manager column.
//
// The cell can hold the manager's ID at the source, their email or their full
// name. Links are made once every row is saved, as a manager is often listed
// below the people who report to them. Only people from the same source match,
// and a name two people share links nobody. A value that matches no one is kept
// on the person, so the Data quality page can show it.

import type { Prisma, PrismaClient } from '@prisma/client';

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const KEY = 'unknownManager';
const MAX_LENGTH = 120;

const asObject = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** The manager written at the source that matched no one, if any. */
export function unknownManagerOf(metadata: unknown): string | null {
  const v = asObject(metadata)[KEY];
  return typeof v === 'string' ? v : null;
}

interface Person {
  id: string;
  externalId: string | null;
  email: string | null;
  fullName: string;
}

/** Finds a person by ID, then email, then full name; null when none or more than one fits. Pure. */
export function managerFinder(people: Person[]): (value: string) => string | null {
  const index = (key: (p: Person) => string) => {
    const map = new Map<string, string | null>();
    for (const p of people) {
      const k = key(p);
      if (k) map.set(k, map.has(k) ? null : p.id);
    }
    return map;
  };
  const maps = [index((p) => norm(p.externalId)), index((p) => norm(p.email)), index((p) => norm(p.fullName))];
  return (value) => {
    const k = norm(value);
    for (const m of maps) if (m.has(k)) return m.get(k) ?? null;
    return null;
  };
}

/**
 * Sets each person's manager from the value in their row. A blank value clears
 * it. Nobody is their own manager, and only people who change are written.
 */
export async function linkManagers(prisma: PrismaClient, dataSourceId: string, refs: Map<string, string | null>): Promise<void> {
  if (refs.size === 0) return;
  const people = await prisma.employee.findMany({
    where: { dataSourceId },
    select: { id: true, externalId: true, email: true, fullName: true, managerId: true, metadata: true },
  });
  const find = managerFinder(people);
  for (const p of people) {
    if (!refs.has(p.id)) continue;
    const value = refs.get(p.id)?.trim() || null;
    const found = value ? find(value) : null;
    const managerId = found === p.id ? null : found;
    const unknown = value && !found ? value.slice(0, MAX_LENGTH) : null;
    const data: Prisma.EmployeeUncheckedUpdateInput = {};
    if (managerId !== p.managerId) data.managerId = managerId;
    if (unknown !== unknownManagerOf(p.metadata)) {
      const { [KEY]: _old, ...rest } = asObject(p.metadata);
      data.metadata = (unknown ? { ...rest, [KEY]: unknown } : rest) as Prisma.InputJsonValue;
    }
    if (Object.keys(data).length) await prisma.employee.update({ where: { id: p.id }, data });
  }
}
