// Organisation profile (O1 sign-up wizard, O2 settings): who the organisation
// is, who Koora talks to there, and how it counts dates and money.
//
// The wizard creates the organisation in one go when it is finished, so a
// half-done wizard leaves nothing behind. Every field can be changed later in
// Settings, by an Owner or Admin.

import { addMembership, prisma, recordActivation } from '@koora/db';
import type { ContactKind, DateFormat, Prisma, SizeBand } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { TeamError, canManage, type TeamActor } from './team';

export * from './organisationOptions';
import { CONNECTOR_FOR_SYSTEM, INDUSTRIES } from './organisationOptions';

const trimmed = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  trimmed(max)
    .nullish()
    .transform((v) => (v ? v : null));
const httpsUrl = (what: string) =>
  z
    .string()
    .trim()
    .max(500)
    .url(`Enter the full address of the ${what}, starting with https://`)
    .refine((u) => u.startsWith('https://'), `The ${what} address must start with https://`);

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const profileSchema = z
  .object({
    name: trimmed(80).min(2, 'Give the organisation a name.'),
    legalName: optionalText(120),
    website: httpsUrl('website').nullish().transform((v) => v ?? null),
    logoUrl: httpsUrl('logo').nullish().transform((v) => v ?? null),
    industry: z.enum(INDUSTRIES).nullish().transform((v) => v ?? null),
    sizeBand: z.enum(['S1_50', 'S51_250', 'S251_1000', 'S1000_PLUS']).nullish().transform((v) => v ?? null),
    countries: z
      .array(z.string().regex(/^[A-Z]{2}$/, 'Countries are two-letter codes, like KE.'))
      .max(60)
      .default([])
      .transform((list) => [...new Set(list)]),
    locations: z
      .array(trimmed(80).min(1))
      .max(30)
      .default([])
      .transform((list) => [...new Set(list)]),
  })
  .strict();

export const contactSchema = z
  .object({
    name: trimmed(120).min(1, 'Add the contact’s name.'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(200),
    phone: optionalText(40),
    address: optionalText(300),
  })
  .strict();

export const contactsSchema = z
  .object({
    primary: contactSchema.nullish(),
    /** Null or left out when billing goes to the primary contact. */
    billing: contactSchema.nullish(),
  })
  .strict();

export const preferencesSchema = z
  .object({
    timezone: z.string().max(64).refine(isTimeZone, 'Choose a time zone from the list.'),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Currencies are three-letter codes, like KES.'),
    fiscalYearStart: z.number().int().min(1).max(12),
    weekStart: z.number().int().min(1).max(7),
    dateFormat: z.enum(['DMY', 'MDY', 'YMD']),
  })
  .strict();

export const contextSchema = z
  .object({
    systemsUsed: z
      .object({ hr: optionalText(60), ats: optionalText(60), payroll: optionalText(60) })
      .strict()
      .default({}),
    goals: z
      .array(z.enum(['HIRING', 'ATTRITION', 'HEADCOUNT', 'COSTS']))
      .max(4)
      .default([])
      .transform((list) => [...new Set(list)]),
  })
  .strict();

export const onboardingSchema = z
  .object({
    organisation: profileSchema,
    contacts: contactsSchema.default({}),
    preferences: preferencesSchema.partial().default({}),
    context: contextSchema.default({}),
    invites: z
      .array(
        z
          .object({
            email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(200),
            role: z.enum(['ADMIN', 'MEMBER', 'VIEWER']),
          })
          .strict(),
      )
      .max(20)
      .default([]),
  })
  .strict();
export type OnboardingInput = z.infer<typeof onboardingSchema>;

/** The dashboard template a new organisation starts with, from what they want to see first. */
export function templateForGoals(goals: readonly string[]): 'recruitment-funnel' | 'workforce-analytics' | 'executive-overview' {
  const set = new Set(goals);
  if (set.size === 1 && set.has('HIRING')) return 'recruitment-funnel';
  if (!set.has('HIRING') && (set.has('ATTRITION') || set.has('HEADCOUNT'))) return 'workforce-analytics';
  return 'executive-overview';
}

/** Koora connectors that match the systems named at sign-up, in order, without repeats. */
export function suggestedConnectors(systems: { hr?: string | null; ats?: string | null; payroll?: string | null } | null | undefined): string[] {
  if (!systems) return [];
  const found = [systems.hr, systems.ats, systems.payroll]
    .map((s) => (s ? CONNECTOR_FOR_SYSTEM[s] : undefined))
    .filter((c): c is string => Boolean(c));
  return [...new Set(found)];
}

function contactRows(organisationId: string, contacts: z.infer<typeof contactsSchema>): Prisma.OrganisationContactCreateManyInput[] {
  const rows: Prisma.OrganisationContactCreateManyInput[] = [];
  const add = (kind: ContactKind, c: z.infer<typeof contactSchema> | null | undefined) => {
    if (c) rows.push({ organisationId, kind, name: c.name, email: c.email, phone: c.phone, address: c.address });
  };
  add('PRIMARY', contacts.primary);
  add('BILLING', contacts.billing);
  return rows;
}

/**
 * Creates the organisation from a finished wizard: profile, contacts,
 * preferences and context, the person as its Owner, and a first dashboard.
 * Refused when the person already works in an organisation (they arrived by
 * invite, or finished the wizard in another tab).
 */
export async function createOnboardedOrganisation(
  userId: string,
  input: OnboardingInput,
  dashboard: { name: string; layoutConfig: Prisma.InputJsonValue },
  now = new Date(),
): Promise<{ id: string; name: string; dashboardId: string }> {
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { organisationId: true } });
    if (!user) throw new TeamError('Sign in again to continue.', 401);
    if (user.organisationId) throw new TeamError('You already belong to an organisation.', 409);

    const o = input.organisation;
    const org = await tx.organisation.create({
      data: {
        name: o.name,
        slug: `org-${randomUUID()}`,
        legalName: o.legalName,
        website: o.website,
        brandLogoUrl: o.logoUrl,
        industry: o.industry,
        sizeBand: o.sizeBand,
        countries: o.countries,
        locations: o.locations,
        ...input.preferences,
        systemsUsed: input.context.systemsUsed,
        goals: input.context.goals,
        onboardingCompletedAt: now,
      },
      select: { id: true, name: true, createdAt: true },
    });
    const contacts = contactRows(org.id, input.contacts);
    if (contacts.length) await tx.organisationContact.createMany({ data: contacts });
    await addMembership(tx, userId, org.id, 'OWNER', { activate: true });
    const layout = await tx.dashboardLayout.create({
      data: { organisationId: org.id, createdByUserId: userId, name: dashboard.name, isDefault: true, layoutConfig: dashboard.layoutConfig },
      select: { id: true },
    });
    return { ...org, dashboardId: layout.id };
  });
  await recordActivation(prisma, created.id, 'SIGNED_UP', created.createdAt);
  return { id: created.id, name: created.name, dashboardId: created.dashboardId };
}

export interface OrganisationProfile {
  id: string;
  name: string;
  legalName: string | null;
  website: string | null;
  logoUrl: string | null;
  industry: string | null;
  sizeBand: SizeBand | null;
  countries: string[];
  locations: string[];
  timezone: string;
  currency: string;
  fiscalYearStart: number;
  /** 1 for Monday to 7 for Sunday. */
  weekStart: number;
  dateFormat: DateFormat;
  systemsUsed: { hr?: string | null; ats?: string | null; payroll?: string | null };
  goals: string[];
  contacts: { primary: z.infer<typeof contactSchema> | null; billing: z.infer<typeof contactSchema> | null };
}

const PROFILE_SELECT = {
  id: true,
  name: true,
  legalName: true,
  website: true,
  brandLogoUrl: true,
  industry: true,
  sizeBand: true,
  countries: true,
  locations: true,
  timezone: true,
  currency: true,
  fiscalYearStart: true,
  weekStart: true,
  dateFormat: true,
  systemsUsed: true,
  goals: true,
  contacts: { select: { kind: true, name: true, email: true, phone: true, address: true } },
} as const;

type ProfileRow = Prisma.OrganisationGetPayload<{ select: typeof PROFILE_SELECT }>;

function toProfile(row: ProfileRow): OrganisationProfile {
  const contact = (kind: ContactKind) => {
    const c = row.contacts.find((x) => x.kind === kind);
    return c ? { name: c.name, email: c.email, phone: c.phone, address: c.address } : null;
  };
  const { brandLogoUrl, contacts: _contacts, systemsUsed, ...rest } = row;
  return {
    ...rest,
    logoUrl: brandLogoUrl,
    systemsUsed: (systemsUsed as OrganisationProfile['systemsUsed'] | null) ?? {},
    contacts: { primary: contact('PRIMARY'), billing: contact('BILLING') },
  };
}

export async function getOrganisationProfile(organisationId: string): Promise<OrganisationProfile | null> {
  const row = await prisma.organisation.findUnique({ where: { id: organisationId }, select: PROFILE_SELECT });
  return row ? toProfile(row) : null;
}

export const profileUpdateSchema = z.discriminatedUnion('section', [
  z.object({ section: z.literal('profile'), data: profileSchema }).strict(),
  z.object({ section: z.literal('contacts'), data: contactsSchema }).strict(),
  // Any of them: the weekly report's page changes the start of the week alone.
  z.object({ section: z.literal('preferences'), data: preferencesSchema.partial() }).strict(),
  z.object({ section: z.literal('context'), data: contextSchema }).strict(),
]);
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

/**
 * Saves one section of the organisation's profile (O2). Owners and Admins
 * only. Returns the profile before and after, for the audit log and undo.
 */
export async function updateOrganisationProfile(
  actor: TeamActor,
  update: ProfileUpdate,
): Promise<{ before: OrganisationProfile; after: OrganisationProfile; changed: string[] }> {
  if (!canManage(actor.role)) throw new TeamError('Only Owners and Admins can change the organisation’s details.', 403);
  const before = await getOrganisationProfile(actor.organisationId);
  if (!before) throw new TeamError('Organisation not found.', 404);
  const id = actor.organisationId;

  await prisma.$transaction(async (tx) => {
    switch (update.section) {
      case 'profile': {
        const { logoUrl, ...rest } = update.data;
        await tx.organisation.update({ where: { id }, data: { ...rest, brandLogoUrl: logoUrl } });
        break;
      }
      case 'preferences':
        await tx.organisation.update({ where: { id }, data: update.data });
        break;
      case 'context':
        await tx.organisation.update({ where: { id }, data: { systemsUsed: update.data.systemsUsed, goals: update.data.goals } });
        break;
      case 'contacts': {
        for (const [key, kind] of [['primary', 'PRIMARY'], ['billing', 'BILLING']] as const) {
          const c = update.data[key];
          if (c === undefined) continue;
          if (c === null) {
            await tx.organisationContact.deleteMany({ where: { organisationId: id, kind } });
          } else {
            await tx.organisationContact.upsert({
              where: { organisationId_kind: { organisationId: id, kind } },
              create: { organisationId: id, kind, ...c },
              update: c,
            });
          }
        }
        break;
      }
    }
  });

  const after = (await getOrganisationProfile(id))!;
  const changed = changedKeys(before, after);
  return { before, after, changed };
}

/** Top-level profile keys whose values differ, for the audit log. */
export function changedKeys(before: OrganisationProfile, after: OrganisationProfile): string[] {
  return (Object.keys(after) as (keyof OrganisationProfile)[]).filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );
}
