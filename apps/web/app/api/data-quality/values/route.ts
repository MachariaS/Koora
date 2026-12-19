import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { setValueMeaning, ValueMeaningError } from '@koora/analytics';
import { parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { audit } from '@/lib/audit';

const bodySchema = z.object({
  field: z.enum(['employmentType', 'status']),
  value: z.string().trim().min(1).max(60),
  meaning: z.string().max(20),
});

/** Says what one of the organisation's own values means, e.g. "Zero hours" is part-time. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, bodySchema);
  if ('error' in parsed) return parsed.error;
  const { field, value, meaning } = parsed.data;
  try {
    const saved = await setValueMeaning(user.organisationId, field, value, meaning);
    await audit(user, 'data.value_meaning', { type: 'value', id: saved.id, label: value }, { field, meaning, people: saved.people });
    return NextResponse.json(saved);
  } catch (err) {
    if (err instanceof ValueMeaningError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
