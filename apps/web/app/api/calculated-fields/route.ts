import { NextRequest, NextResponse } from 'next/server';
import { FORMULA_FUNCTIONS, createCalculatedField, formulaFields, getMetricFields, isKnownModel, listCalculatedFields, modelLabelFor } from '@koora/analytics';
import { calculatedFieldCreateSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';
import { calculatedFieldErrorResponse } from './errors';

/** The organisation's calculated fields (D1.5), and what a formula can be made of. */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const [calculated, fields] = await Promise.all([listCalculatedFields(user.organisationId), getMetricFields(user.organisationId)]);
  const models = [...new Set(Object.values(fields).map((f) => f.model))].filter((m) => isKnownModel(m, fields));
  return NextResponse.json({
    calculated,
    datasets: models.map((m) => ({ entity: m, label: modelLabelFor(m, fields), fields: formulaFields(m, fields) })),
    functions: FORMULA_FUNCTIONS,
  });
}

export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, calculatedFieldCreateSchema);
  if ('error' in parsed) return parsed.error;
  try {
    const field = await createCalculatedField(user.organisationId, user.id, parsed.data);
    await audit(user, 'calculated_field.update', { type: 'calculated_field', id: field.id, label: field.label }, { created: true, formula: field.formula });
    return NextResponse.json({ field: { id: field.id, fieldKey: `${field.entity}.calc.${field.key}`, label: field.label } }, { status: 201 });
  } catch (err) {
    return calculatedFieldErrorResponse(err);
  }
}
