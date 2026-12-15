import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { parseBody } from '@/lib/validation';
import { PrefillError, prefillFromWebsite } from '@/lib/onboarding/prefill';

const prefillSchema = z.object({ website: z.string().trim().min(4).max(500) }).strict();

/**
 * Suggests a name, logo and industry from the organisation's public website
 * (O1). Signed-in people only; the page is fetched with the checks in
 * lib/onboarding/prefill.ts.
 */
export async function POST(request: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = await parseBody(request, prefillSchema);
  if ('error' in parsed) return parsed.error;
  const website = /^https?:\/\//i.test(parsed.data.website) ? parsed.data.website : `https://${parsed.data.website}`;
  try {
    return NextResponse.json(await prefillFromWebsite(website));
  } catch (err) {
    if (err instanceof PrefillError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.warn('[onboarding] prefill failed:', (err as Error).message);
    return NextResponse.json({ error: 'We could not read that website. Fill in the details yourself.' }, { status: 422 });
  }
}
