import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { listAirtableBases } from '@koora/connectors';
import { airtableBasesSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';

export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = await parseBody(request, airtableBasesSchema);
  if ('error' in parsed) return parsed.error;
  const { apiKey } = parsed.data;

  try {
    const bases = await listAirtableBases(apiKey);
    return NextResponse.json({ bases });
  } catch {
    return NextResponse.json(
      { error: 'Could not list Airtable bases. Check your personal access token and try again.' },
      { status: 400 },
    );
  }
}
