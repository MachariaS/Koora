import { NextRequest, NextResponse } from 'next/server';
import { fieldAccessSchema, setFieldRestricted } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, teamErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Marks a custom field or dataset column restricted, or lifts it. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, fieldAccessSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    const field = await setFieldRestricted(user, id, parsed.data.restricted);
    await audit(user, 'team.field_access', { type: 'field', id, label: `${field.dataset}: ${field.label}` }, {
      restricted: field.restricted,
    });
    return NextResponse.json({ field });
  } catch (err) {
    return teamErrorResponse(err);
  }
}
