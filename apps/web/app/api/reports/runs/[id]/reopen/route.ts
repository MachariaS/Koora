import { NextRequest, NextResponse } from 'next/server';
import { reopenReportRun } from '@koora/agent';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** Takes an approved report that reached nobody back to a draft, e.g. to correct an address. */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  try {
    const run = await reopenReportRun(user.organisationId, (await params).id);
    await audit(user, 'report.edit', { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` }, { reopened: true });
    return NextResponse.json({ run });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
