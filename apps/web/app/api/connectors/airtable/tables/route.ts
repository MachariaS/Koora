import { auth } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { listAirtableTables } from '@koora/connectors';
import { airtableTablesSchema, parseBody } from '@/lib/validation';
import { requireManager } from '@/lib/agent/session';

export async function POST(request: NextRequest) {
  const manager = await requireManager();
  if (manager instanceof NextResponse) return manager;

  const { userId: clerkId } = await auth();
  if (!clerkId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = await parseBody(request, airtableTablesSchema);
  if ('error' in parsed) return parsed.error;
  const { apiKey, baseId } = parsed.data;

  try {
    const tables = await listAirtableTables(apiKey, baseId);
    return NextResponse.json({ tables });
  } catch {
    return NextResponse.json(
      { error: 'Could not list tables for this base. Check your personal access token and try again.' },
      { status: 400 },
    );
  }
}
