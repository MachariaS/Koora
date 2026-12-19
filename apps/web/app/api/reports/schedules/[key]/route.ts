import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { isReportKey } from '@koora/analytics';
import { saveReportSchedule } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const putSchema = z.object({
  enabled: z.boolean(),
  day: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  timezone: z.string().min(1).max(60),
  recipients: z.array(z.string().trim().toLowerCase().email('Enter a valid email address.')).max(20, 'A report can go to at most 20 people.'),
  needsApproval: z.boolean(),
});

/** Sets when a report is prepared, who it goes to, and whether someone approves it first. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { key } = await params;
  if (!isReportKey(key)) return NextResponse.json({ error: 'Unknown report.' }, { status: 404 });
  const parsed = await parseBody(request, putSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const schedule = await saveReportSchedule(user.organisationId, user.id, key, parsed.data);
    const { recipients, ...rest } = parsed.data;
    await audit(user, 'report.schedule', { type: 'report', id: key }, { ...rest, recipients: recipients.length });
    return NextResponse.json({ schedule });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
