import { NextRequest, NextResponse } from 'next/server';
import { previewFormula } from '@koora/analytics';
import { formulaPreviewSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { calculatedFieldErrorResponse } from '../errors';

/** Checks a formula and runs it on a few records, without saving anything. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, formulaPreviewSchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json({ preview: await previewFormula(user.organisationId, parsed.data.entity, parsed.data.formula) });
  } catch (err) {
    return calculatedFieldErrorResponse(err);
  }
}
