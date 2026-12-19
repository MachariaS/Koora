// Matching incoming rows to people a data source already holds (F3.5).
//
// Imports and syncs used to find an existing person only by the source's own
// record ID, so a sheet without an ID column, or a file re-read after its
// mapping changed, created everyone again. A row now matches, in order: the
// same external ID, the same email (any case), or the same full name, among
// the source's people that no earlier row of this run has claimed. A match is
// updated in place, so its id, manager links and history stay.

import type { Prisma, PrismaClient } from '@prisma/client';
import { withUnreadValues, type UnreadValues } from './employeeValues';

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
  metadata?: unknown;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Finds each row's existing person once per run. Pure, given the source's people. */
export class EmployeeMatcher {
  private readonly byExternalId = new Map<string, Known>();
  private readonly byEmail = new Map<string, Known[]>();
  private readonly byName = new Map<string, Known[]>();
  private readonly claimed = new Set<string>();
  private readonly metadata = new Map<string, unknown>();

  constructor(people: Known[]) {
    for (const p of people) {
      if (p.metadata) this.metadata.set(p.id, p.metadata);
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

  /** What the matched person's metadata held when the run began. */
  metadataOf(id: string): unknown {
    return this.metadata.get(id);
  }

  /** Remembers metadata this run saved, for a person listed twice. */
  setMetadata(id: string, metadata: unknown): void {
    this.metadata.set(id, metadata);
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
    select: { id: true, externalId: true, email: true, fullName: true, metadata: true },
  });
  return new EmployeeMatcher(people);
}

/**
 * Updates the matched person or creates one, and returns their id. `data` is everything the row
 * sets; the external ID is added when the row has one. `unread` is the values
 * of the row that could not be read, kept on the person until a later row can be.
 */
export async function saveEmployeeRow(
  prisma: PrismaClient,
  matcher: EmployeeMatcher,
  data: Prisma.EmployeeUncheckedCreateInput,
  unread: UnreadValues = {},
): Promise<string> {
  const externalId = data.externalId?.trim() || null;
  const id = matcher.match({ externalId, email: data.email, fullName: data.fullName });
  const metadata = withUnreadValues(id ? matcher.metadataOf(id) : undefined, unread);
  const row = {
    ...data,
    externalId: externalId ?? undefined,
    ...(metadata ? { metadata: metadata as Prisma.InputJsonValue } : {}),
  };
  if (id) {
    await prisma.employee.update({ where: { id }, data: row });
    if (metadata) matcher.setMetadata(id, metadata);
    return id;
  }
  const created = await prisma.employee.create({ data: row, select: { id: true } });
  matcher.created(created.id, externalId);
  if (metadata) matcher.setMetadata(created.id, metadata);
  return created.id;
}
