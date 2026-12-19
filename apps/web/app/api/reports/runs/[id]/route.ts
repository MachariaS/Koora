import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { deleteReportDraft, updateReportDraft } from '@koora/agent';
import { parseBody } from '@/lib/validation';
import { requireManager, versionErrorResponse } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

type Context = { params: Promise<{ id: string }> };

const note = z.string().trim().max(1000);
const patchSchema = z
  .object({
    /** The revision on screen, so a change made by someone else is not overwritten. */
    revision: z.number().int().min(1),
    summary: z.string().trim().max(2000).optional(),
    notes: z.object({ trend: note, departments: note, mix: note }).partial().strict().optional(),
    hiddenSections: z.array(z.enum(['trend', 'departments', 'mix'])).max(3).optional(),
    recipients: z.array(z.string().trim().toLowerCase().email('Enter a valid email address.')).max(20, 'A report can go to at most 20 people.').optional(),
  })
  .strict();

/** Edits a draft: its words, its sections and who it goes to. */
export async function PATCH(request: NextRequest, { params }: Context) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, patchSchema);
  if ('error' in parsed) return parsed.error;
  const { revision, ...patch } = parsed.data;
  try {
    const run = await updateReportDraft(user.organisationId, (await params).id, revision, patch);
    await audit(user, 'report.edit', { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` }, undefined, { dedupeMinutes: 10 });
    return NextResponse.json({ run });
  } catch (err) {
    return versionErrorResponse(err);
  }
}

/** Deletes a draft. Sent reports are kept. */
export async function DELETE(_request: NextRequest, { params }: Context) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  try {
    const run = await deleteReportDraft(user.organisationId, (await params).id);
    await audit(user, 'report.delete', { type: 'report', id: run.id, label: `${run.title}, ${run.periodLabel}` });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return versionErrorResponse(err);
  }
}
