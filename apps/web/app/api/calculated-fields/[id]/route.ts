import { NextRequest, NextResponse } from 'next/server';
import { removeCalculatedField, restoreCalculatedField, updateCalculatedField } from '@koora/analytics';
import { calculatedFieldUpdateSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { calculatedFieldErrorResponse } from '../errors';

type Params = { params: Promise<{ id: string }> };

/** Changes a calculated field, or puts a removed one back. */
export async function PATCH(request: NextRequest, { params }: Params) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, calculatedFieldUpdateSchema);
  if ('error' in parsed) return parsed.error;
  const { id } = await params;
  try {
    if ('restore' in parsed.data) {
      const field = await restoreCalculatedField(user.organisationId, id);
      await audit(user, 'calculated_field.update', { type: 'calculated_field', id, label: field.label }, { restored: true });
      return NextResponse.json({ ok: true });
    }
    const { before, updated } = await updateCalculatedField(user.organisationId, id, parsed.data);
    await audit(user, 'calculated_field.update', { type: 'calculated_field', id, label: updated.label }, {
      before: { label: before.label, formula: before.formula },
      after: { label: updated.label, formula: updated.formula },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return calculatedFieldErrorResponse(err);
  }
}

/** Takes a calculated field out of use; PATCH with { restore: true } puts it back. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const { id } = await params;
  try {
    const field = await removeCalculatedField(user.organisationId, id);
    await audit(user, 'calculated_field.delete', { type: 'calculated_field', id, label: field.label }, { formula: field.formula });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return calculatedFieldErrorResponse(err);
  }
}
