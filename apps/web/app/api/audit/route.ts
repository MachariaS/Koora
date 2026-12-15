import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AUDIT_CATEGORIES, listAuditEvents, prisma, type AuditCategory } from '@koora/db';
import { requireManager } from '@/lib/agent/session';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-01-31.')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Use a real date.');

const querySchema = z.object({
  category: z.enum(Object.keys(AUDIT_CATEGORIES) as [AuditCategory, ...AuditCategory[]]).optional(),
  from: day.optional(),
  to: day.optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/**
 * The organisation's audit log (F4.5): who viewed, exported, changed or
 * deleted what, newest first. Owners and Admins only.
 */
export async function GET(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const params = Object.fromEntries(
    [...request.nextUrl.searchParams.entries()].filter(([, v]) => v !== ''),
  );
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid filter.' }, { status: 400 });
  }
  const { category, from, to, cursor, limit } = parsed.data;
  // "to" is a whole day: entries before the start of the next one.
  const end = to ? new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000) : undefined;
  const page = await listAuditEvents(prisma, user.organisationId, {
    category,
    from: from ? new Date(`${from}T00:00:00Z`) : undefined,
    to: end,
    cursor,
    limit,
  });
  return NextResponse.json({ ...page, categories: AUDIT_CATEGORIES });
}
