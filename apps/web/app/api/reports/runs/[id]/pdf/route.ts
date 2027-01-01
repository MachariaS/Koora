import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { getReportRun } from '@koora/agent';
import { renderReportPdf, reportFileName } from '@koora/agent/report-pdf';
import { requireOrgUser } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

/** The PDF of a prepared report. Everyone may download a sent one; only Owners and Admins one that is not. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const found = await getReportRun(user.organisationId, (await params).id);
  const manager = user.role === 'OWNER' || user.role === 'ADMIN';
  if (!found || (found.run.status !== 'SENT' && !manager)) {
    return NextResponse.json({ error: 'That report no longer exists.' }, { status: 404 });
  }
  const organisation = await prisma.organisation.findUnique({ where: { id: user.organisationId }, select: { name: true } });
  const logoUrl = found.report.agency?.logoUrl;
  // The connectors are slow to load, and only an agency's clients need them here.
  const logo = logoUrl ? await (await import('@koora/connectors')).fetchLogo(logoUrl) : null;
  const pdf = await renderReportPdf(organisation?.name ?? '', found.run, found.report, logo);
  await audit(user, 'report.export_pdf', { type: 'report', id: found.run.id, label: `${found.run.title}, ${found.run.periodLabel}` }, undefined, { dedupeMinutes: 10 });
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${reportFileName(found.run)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
