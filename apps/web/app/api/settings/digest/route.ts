import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDigestSettings, saveDigestSettings } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireOrgUser, versionErrorResponse, requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const putSchema = z
  .object({
    enabled: z.boolean(),
    dayOfWeek: z.number().int().min(0).max(6),
    hour: z.number().int().min(0).max(23),
    recipients: z.array(z.string().trim().toLowerCase().email()).max(20),
  })
  .refine((s) => !s.enabled || s.recipients.length > 0, { message: 'Choose at least one recipient.', path: ['recipients'] });

/** The organisation's weekly digest settings, and who can receive it. */
export async function GET() {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  try {
    return NextResponse.json({ digest: await getDigestSettings(user.organisationId) });
  } catch (err) {
    return versionErrorResponse(err);
  }
}

/** Turns the digest on or off, and sets its day, hour and recipients. */
export async function PUT(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, putSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const digest = await saveDigestSettings(user.organisationId, user.id, parsed.data);
    const { enabled, dayOfWeek, hour, recipients } = parsed.data;
    await audit(user, 'org.digest', undefined, { enabled, dayOfWeek, hour, recipients: recipients.length });
    return NextResponse.json({ digest });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
