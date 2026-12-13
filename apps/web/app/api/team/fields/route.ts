import { NextResponse } from 'next/server';
import { listFieldAccess } from '@koora/agent';
import { requireManager } from '@/lib/agent/session';

/** Fields that can be restricted to Owners and Admins, and which already are (F3.6). */
export async function GET() {
  const user = await requireManager();
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ fields: await listFieldAccess(user.organisationId) });
}
