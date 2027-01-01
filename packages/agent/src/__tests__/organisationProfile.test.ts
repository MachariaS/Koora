import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { prisma } from '@koora/db';
import { createTestOrg, createTestUser, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import {
  createOnboardedOrganisation,
  getOrganisationProfile,
  onboardingSchema,
  profileUpdateSchema,
  suggestedConnectors,
  templateForGoals,
  updateOrganisationProfile,
} from '../organisationProfile';
import { TeamError } from '../team';

describe('organisation profile (O1, no database)', () => {
  it('picks the starting dashboard from what they want to see first', () => {
    expect(templateForGoals(['HIRING'])).toBe('recruitment-funnel');
    expect(templateForGoals(['ATTRITION'])).toBe('workforce-analytics');
    expect(templateForGoals(['HEADCOUNT', 'ATTRITION'])).toBe('workforce-analytics');
    expect(templateForGoals(['HIRING', 'HEADCOUNT'])).toBe('executive-overview');
    expect(templateForGoals(['COSTS'])).toBe('executive-overview');
    expect(templateForGoals([])).toBe('executive-overview');
  });

  it('suggests the connectors that match the systems they use', () => {
    expect(suggestedConnectors({ hr: 'BambooHR', ats: 'Greenhouse', payroll: 'Spreadsheets' })).toEqual([
      'BAMBOOHR',
      'GREENHOUSE',
      'GOOGLE_SHEETS',
    ]);
    expect(suggestedConnectors({ hr: 'Spreadsheets', payroll: 'Spreadsheets' })).toEqual(['GOOGLE_SHEETS']);
    expect(suggestedConnectors({ hr: 'Workday' })).toEqual([]);
    expect(suggestedConnectors(null)).toEqual([]);
  });

  it('needs only a name, and checks what it is given', () => {
    const minimal = onboardingSchema.safeParse({ organisation: { name: 'Acme' } });
    expect(minimal.success).toBe(true);
    if (minimal.success) {
      expect(minimal.data.organisation).toMatchObject({ website: null, countries: [], locations: [] });
      expect(minimal.data.invites).toEqual([]);
    }
    const bad = (organisation: object, rest: object = {}) =>
      onboardingSchema.safeParse({ organisation: { name: 'Acme', ...organisation }, ...rest }).success;
    expect(bad({ name: 'A' })).toBe(false);
    expect(bad({ website: 'http://acme.example' })).toBe(false);
    expect(bad({ countries: ['Kenya'] })).toBe(false);
    expect(bad({ industry: 'Wizardry' })).toBe(false);
    expect(bad({ extra: true })).toBe(false);
    expect(bad({}, { preferences: { timezone: 'Mars/Olympus' } })).toBe(false);
    expect(bad({}, { preferences: { currency: 'kes' } })).toBe(false);
    expect(bad({}, { preferences: { fiscalYearStart: 13 } })).toBe(false);
    expect(bad({}, { invites: [{ email: 'a@b.co', role: 'OWNER' }] })).toBe(false);
    expect(bad({}, { preferences: { timezone: 'Africa/Nairobi', fiscalYearStart: 7 } })).toBe(true);
  });
});

describe.skipIf(!hasTestDatabase)('organisation profile (O1, O2)', () => {
  const created: string[] = [];
  const users: string[] = [];
  let otherOrgId: string;

  async function newUser(): Promise<string> {
    const user = await prisma.user.create({ data: { clerkId: `test-${randomUUID()}`, email: `${randomUUID()}@test.koora` } });
    users.push(user.id);
    return user.id;
  }

  beforeAll(async () => {
    otherOrgId = (await createTestOrg(prisma, 'Someone else')).id;
    created.push(otherOrgId);
  });

  afterAll(async () => {
    for (const id of created) await deleteTestOrg(prisma, id);
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  it('creates the organisation, its contacts, the Owner and a first dashboard in one go', async () => {
    const userId = await newUser();
    const input = onboardingSchema.parse({
      organisation: { name: 'Acme Kenya', legalName: 'Acme Kenya Ltd', website: 'https://acme.example', industry: 'Technology', sizeBand: 'S51_250', countries: ['KE', 'UG', 'KE'], locations: ['Nairobi'] },
      contacts: { primary: { name: 'Wanjiru', email: 'HR@Acme.example' } },
      preferences: { fiscalYearStart: 7 },
      context: { systemsUsed: { ats: 'Greenhouse' }, goals: ['HIRING'] },
    });
    const org = await createOnboardedOrganisation(userId, input, { name: 'Recruitment Funnel', layoutConfig: { widgets: [] } });
    created.push(org.id);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user).toMatchObject({ organisationId: org.id, role: 'OWNER' });
    const profile = await getOrganisationProfile(org.id);
    expect(profile).toMatchObject({
      name: 'Acme Kenya',
      legalName: 'Acme Kenya Ltd',
      countries: ['KE', 'UG'],
      timezone: 'Africa/Nairobi',
      fiscalYearStart: 7,
      goals: ['HIRING'],
      systemsUsed: { ats: 'Greenhouse' },
      contacts: { primary: { name: 'Wanjiru', email: 'hr@acme.example' }, billing: null },
    });
    const layout = await prisma.dashboardLayout.findUniqueOrThrow({ where: { id: org.dashboardId } });
    expect(layout).toMatchObject({ organisationId: org.id, isDefault: true, createdByUserId: userId });
    const orgRow = await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } });
    expect(orgRow.onboardingCompletedAt).not.toBeNull();
    expect(await prisma.activationEvent.count({ where: { organisationId: org.id, step: 'SIGNED_UP' } })).toBe(1);

    // A second submit (another tab) is refused and creates nothing.
    const again = createOnboardedOrganisation(userId, input, { name: 'x', layoutConfig: { widgets: [] } });
    await expect(again).rejects.toMatchObject({ status: 409 });
    expect(await prisma.organisation.count({ where: { name: 'Acme Kenya', id: { not: org.id } } })).toBe(0);
  });

  it('lets Owners and Admins edit each section later, in their own organisation only', async () => {
    const userId = await newUser();
    const org = await createOnboardedOrganisation(userId, onboardingSchema.parse({ organisation: { name: 'Beta Co' } }), {
      name: 'Executive Overview',
      layoutConfig: { widgets: [] },
    });
    created.push(org.id);
    const owner = { id: userId, organisationId: org.id, role: 'OWNER' as const };

    const profile = profileUpdateSchema.parse({ section: 'profile', data: { name: 'Beta Company', website: 'https://beta.example' } });
    const res = await updateOrganisationProfile(owner, profile);
    expect(res.after).toMatchObject({ name: 'Beta Company', website: 'https://beta.example' });
    expect(res.changed).toEqual(expect.arrayContaining(['name', 'website']));

    const contacts = profileUpdateSchema.parse({
      section: 'contacts',
      data: { primary: { name: 'A', email: 'a@beta.example' }, billing: { name: 'B', email: 'b@beta.example', phone: '+254700000000' } },
    });
    expect((await updateOrganisationProfile(owner, contacts)).after.contacts.billing).toMatchObject({ phone: '+254700000000' });
    const clearBilling = profileUpdateSchema.parse({ section: 'contacts', data: { billing: null } });
    const cleared = await updateOrganisationProfile(owner, clearBilling);
    expect(cleared.after.contacts).toMatchObject({ primary: { name: 'A' }, billing: null });

    const prefs = profileUpdateSchema.parse({ section: 'preferences', data: { timezone: 'Africa/Kampala', currency: 'UGX', fiscalYearStart: 1, dateFormat: 'YMD' } });
    expect((await updateOrganisationProfile(owner, prefs)).after).toMatchObject({ currency: 'UGX', dateFormat: 'YMD', weekStart: 1 });
    // One preference can change on its own.
    const sunday = await updateOrganisationProfile(owner, profileUpdateSchema.parse({ section: 'preferences', data: { weekStart: 7 } }));
    expect([sunday.changed, sunday.after.weekStart, sunday.after.currency]).toEqual([['weekStart'], 7, 'UGX']);

    const member = await createTestUser(prisma, { organisationId: org.id, role: 'MEMBER' });
    users.push(member.id);
    await expect(
      updateOrganisationProfile({ id: member.id, organisationId: org.id, role: 'MEMBER' }, profile),
    ).rejects.toBeInstanceOf(TeamError);

    // The other organisation is untouched.
    expect((await getOrganisationProfile(otherOrgId))?.name).toBe('Someone else');
  });
});
