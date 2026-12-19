import { NextRequest, NextResponse } from 'next/server';
import { checkDatasetLink } from '@koora/analytics';
import { datasetLinkSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';
import { datasetLinkErrorResponse } from '../errors';

/** How well two fields match, before a link is saved. */
export async function POST(request: NextRequest) {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  const parsed = await parseBody(request, datasetLinkSchema);
  if ('error' in parsed) return parsed.error;
  try {
    return NextResponse.json({ check: await checkDatasetLink(user.organisationId, parsed.data.a, parsed.data.b) });
  } catch (err) {
    return datasetLinkErrorResponse(err);
  }
}
