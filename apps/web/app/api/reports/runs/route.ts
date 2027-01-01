import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { REPORT_KEYS } from '@koora/analytics';
import { createReportDraft } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const bodySchema = z.object({
  reportKey: z.enum(REPORT_KEYS),
  period: z.string().max(10),
});

/** Prepares a report for review: its figures are frozen and its commentary drafted (D4). */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, bodySchema);
  if ('error' in parsed) return parsed.error;
  try {
    const run = await createReportDraft(user.organisationId, parsed.data.reportKey, parsed.data.period);
    await audit(user, 'report.draft', { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` });
    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
