import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setEmployeeStartDate } from '@koora/analytics';
import { parseBody } from '@/lib/validation';
import { requireOrgUser } from '@/lib/agent/session';

const patchSchema = z.object({
  /** A calendar date (YYYY-MM-DD) or an ISO time, or null to clear it again (undo). */
  startDate: z
    .string()
    .refine((s) => /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(Date.parse(s)), 'Use a date like 2024-03-01.')
    .refine((s) => Date.parse(s) <= Date.now() + 366 * 86_400_000, 'That date is too far ahead.')
    .nullable(),
});

/** Sets a person's start date, the fix for a missing one. Returns the old value for undo. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireOrgUser();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, patchSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  const { startDate } = parsed.data;
  const date = startDate === null ? null : new Date(/^\d{4}-\d{2}-\d{2}$/.test(startDate) ? `${startDate}T00:00:00Z` : startDate);
  const saved = await setEmployeeStartDate(user.organisationId, id, date);
  if (!saved) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return NextResponse.json({ employee: saved });
}
