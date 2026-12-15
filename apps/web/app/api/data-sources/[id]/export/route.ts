import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@koora/db';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const COLUMNS = [
  ['Employee ID', 'externalId'],
  ['Full Name', 'fullName'],
  ['Email', 'email'],
  ['Department', 'department'],
  ['Job Title', 'jobTitle'],
  ['Level', 'level'],
  ['Employment Type', 'employmentType'],
  ['Status', 'status'],
  ['Start Date', 'startDate'],
  ['End Date', 'endDate'],
  ['Location', 'location'],
] as const;

type Field = (typeof COLUMNS)[number][1];

function cell(v: unknown): string {
  if (v == null) return '';
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  // Neutralise spreadsheet formula injection, then quote per RFC 4180.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Download the employees imported from one data source as CSV. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const [user, source] = await Promise.all([
    prisma.user.findUnique({ where: { clerkId }, select: { id: true, organisationId: true } }),
    prisma.dataSource.findUnique({ where: { id }, select: { name: true, organisationId: true } }),
  ]);
  if (!source || !user?.organisationId || source.organisationId !== user.organisationId) {
    return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  }

  const employees = await prisma.employee.findMany({
    where: { dataSourceId: id },
    orderBy: { fullName: 'asc' },
    select: Object.fromEntries(COLUMNS.map(([, f]) => [f, true])) as Record<Field, true>,
  });

  const lines = [
    COLUMNS.map(([h]) => h).join(','),
    ...employees.map((e) => COLUMNS.map(([, f]) => cell(e[f])).join(',')),
  ];

  await audit(
    { id: user.id, organisationId: user.organisationId },
    'source.export',
    { type: 'source', id, label: source.name },
    { rows: employees.length },
  );

  const base = source.name.replace(/\.(csv|xlsx)$/i, '').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'data-source';
  return new NextResponse(lines.join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${base}-employees.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
