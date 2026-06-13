import { NextResponse } from 'next/server';
import { currentUser } from '@clerk/nextjs/server';

// Profile is now sourced from Clerk. The PUT endpoint is a no-op kept for
// backward-compatibility with the profile page UI until it's migrated to
// Clerk's <UserProfile /> component.
export async function GET() {
  const user = await currentUser();
  return NextResponse.json({
    displayName:
      [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'Team Member',
    avatarDataUrl: null, // Clerk imageUrl is an external URL, not a data URL
  });
}

export async function PUT() {
  return NextResponse.json({ ok: true });
}
