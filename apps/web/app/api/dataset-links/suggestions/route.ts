import { NextResponse } from 'next/server';
import { suggestDatasetLinks } from '@koora/analytics';
import { requireManager } from '@/lib/agent/session';

/** Links that look right from field names and values in common. Apart from the list, as it reads a sample of every dataset. */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ suggestions: await suggestDatasetLinks(user.organisationId) });
}
