import { NextRequest, NextResponse } from 'next/server';
import { canManage, getOrganisationProfile, profileUpdateSchema, updateOrganisationProfile } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/**
 * The organisation's profile (O2). Everyone in the organisation reads the
 * profile and preferences; contacts are for Owners and Admins, who alone can
 * change anything.
 */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const profile = await getOrganisationProfile(user.organisationId);
  if (!profile) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  const manager = canManage(user.role);
  return NextResponse.json({
    profile: manager ? profile : { ...profile, contacts: null },
    canEdit: manager,
  });
}

/** Saves one section: profile, contacts, preferences or context. */
export async function PATCH(request: NextRequest) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, profileUpdateSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const { before, after, changed } = await updateOrganisationProfile(user, parsed.data);
    if (changed.length) {
      // Field names only: contacts are people, so their details stay out of the log.
      await audit(user, 'org.profile', { type: 'organisation', id: after.id, label: after.name }, {
        section: parsed.data.section,
        changed,
        ...(changed.includes('name') ? { previousName: before.name } : {}),
      });
    }
    return NextResponse.json({ profile: after, previous: before, changed, canEdit: true });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
