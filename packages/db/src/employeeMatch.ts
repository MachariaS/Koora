// Matching incoming rows to people a data source already holds (F3.5).
//
// Imports and syncs used to find an existing person only by the source's own
// record ID, so a sheet without an ID column, or a file re-read after its
// mapping changed, created everyone again. A row now matches, in order: the
// same external ID, the same email (any case), or the same full name, among
// the source's people that no earlier row of this run has claimed. A match is
// updated in place, so its id, manager links and history stay.

import type { Prisma, PrismaClient } from '@prisma/client';

export interface MatchKeys {
  externalId?: string | null;
  email?: string | null;
  fullName?: string | null;
}

interface Known {
  id: string;
  externalId: string | null;
  email: string | null;
  fullName: string;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Finds each row's existing person once per run. Pure, given the source's people. */
export class EmployeeMatcher {
  private readonly byExternalId = new Map<string, Known>();
  private readonly byEmail = new Map<string, Known[]>();
  private readonly byName = new Map<string, Known[]>();
  private readonly claimed = new Set<string>();

  constructor(people: Known[]) {
    for (const p of people) {
      if (p.externalId) this.byExternalId.set(p.externalId, p);
      const email = norm(p.email);
      if (email) this.byEmail.set(email, [...(this.byEmail.get(email) ?? []), p]);
      const name = norm(p.fullName);
      if (name) this.byName.set(name, [...(this.byName.get(name) ?? []), p]);
    }
  }

  /**
   * The id of the person this row updates, or null to create one. A person is
   * matched by email or name at most once per run; an ID always finds its
   * person, as the source's IDs are unique, so a record listed twice updates
   * the same person.
   */
  match(keys: MatchKeys): string | null {
    const free = (p: Known | undefined) => (p && !this.claimed.has(p.id) ? p : undefined);
    const externalId = keys.externalId?.trim();
    const byId = externalId ? this.byExternalId.get(externalId) : undefined;
    if (byId) {
      this.claimed.add(byId.id);
      return byId.id;
    }
    // A row with an ID never takes over a person who has a different ID.
    const compatible = (p: Known) => !externalId || !p.externalId || p.externalId === externalId;
    const found =
      this.byEmail.get(norm(keys.email))?.find((p) => free(p) && compatible(p)) ??
      this.byName.get(norm(keys.fullName))?.find((p) => free(p) && compatible(p));
    if (!found) return null;
    this.claimed.add(found.id);
    if (externalId) this.byExternalId.set(externalId, { ...found, externalId });
    return found.id;
  }

  /** Records a person this run created, so a later row with the same ID updates them. */
  created(id: string, externalId: string | null): void {
    this.claimed.add(id);
    if (externalId) this.byExternalId.set(externalId, { id, externalId, email: null, fullName: '' });
  }
}

/** A matcher over everyone the data source holds now. */
export async function employeeMatcherFor(prisma: PrismaClient, dataSourceId: string): Promise<EmployeeMatcher> {
  const people = await prisma.employee.findMany({
    where: { dataSourceId },
    select: { id: true, externalId: true, email: true, fullName: true },
  });
  return new EmployeeMatcher(people);
}

/**
 * Updates the matched person or creates one. `data` is everything the row
 * sets; the external ID is added when the row has one.
 */
export async function saveEmployeeRow(
  prisma: PrismaClient,
  matcher: EmployeeMatcher,
  data: Prisma.EmployeeUncheckedCreateInput,
): Promise<'created' | 'updated'> {
  const externalId = data.externalId?.trim() || null;
  const id = matcher.match({ externalId, email: data.email, fullName: data.fullName });
  const row = { ...data, ...(externalId ? { externalId } : { externalId: undefined }) };
  if (id) {
    await prisma.employee.update({ where: { id }, data: row });
    return 'updated';
  }
  const created = await prisma.employee.create({ data: row, select: { id: true } });
  matcher.created(created.id, externalId);
  return 'created';
}
