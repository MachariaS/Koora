import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setAlertSensitivity } from '@koora/agent';
import { ALERT_SENSITIVITIES, type AlertSensitivity } from '@koora/agent/organisationOptions';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { parseBody } from '@/lib/validation';

export const maxDuration = 60;

const putSchema = z.object({ sensitivity: z.enum(Object.keys(ALERT_SENSITIVITIES) as [AlertSensitivity, ...AlertSensitivity[]]) }).strict();

/** Sets how unusual a month must be before the organisation gets an alert (A1), and checks again with that. */
export async function PUT(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, putSchema);
  if ('error' in parsed) return parsed.error;
  const { sensitivity } = parsed.data;
  const check = await setAlertSensitivity(user.organisationId, sensitivity);
  await audit(user, 'org.alerts', undefined, { sensitivity });
  return NextResponse.json({ sensitivity, check });
}
