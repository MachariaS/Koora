import { NextRequest, NextResponse } from 'next/server';
import { PurposeError, getPurposeSetup, listDatasetPurposes } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';
import { leaveOut, setUpCards } from '@/lib/cardSets';
import { cardSetSchema, parseBody } from '@/lib/validation';

const purposeErrorResponse = (err: unknown): NextResponse => {
  if (err instanceof PurposeError) return NextResponse.json({ error: err.message }, { status: err.status });
  throw err;
};

/** What each dataset holds, as far as Koora knows (F5). With ?dataset=, everything needed to check one of them. */
export async function GET(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const dataset = request.nextUrl.searchParams.get('dataset');
  if (!dataset) return NextResponse.json({ datasets: await listDatasetPurposes(user.organisationId) });
  try {
    return NextResponse.json({ setup: await getPurposeSetup(user.organisationId, dataset) });
  } catch (err) {
    return purposeErrorResponse(err);
  }
}

/** Saves what a dataset holds and which column is which, and makes its dashboard. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, cardSetSchema);
  if ('error' in parsed) return parsed.error;
  const input = parsed.data;
  try {
    if (input.purpose === 'other') {
      await leaveOut(user, input.datasetId);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json(await setUpCards(user, input), { status: input.dashboard ? 201 : 200 });
  } catch (err) {
    return purposeErrorResponse(err);
  }
}
