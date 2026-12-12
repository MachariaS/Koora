/**
 * Moves Koora users from the Clerk development instance to the production one.
 *
 * Each Clerk instance has its own user IDs, and Koora finds a user by `clerkId`. Without this,
 * everyone would land in a new, empty organisation the first time they signed in on production.
 * For each user with an email, this finds or creates the matching user in the production instance
 * and points `User.clerkId` at it. Signing in on production with that email (by code or Google)
 * then reaches the existing account. Safe to run more than once.
 */
import type { prisma as db } from '@koora/db';

type PrismaClient = typeof db;

const CLERK_API = 'https://api.clerk.com/v1';

export interface ClerkMigrationResult {
  moved: number;
  alreadyMoved: number;
  createdInClerk: number;
  skipped: { userId: string; reason: string }[];
}

interface ClerkUser {
  id: string;
}

async function clerk<T>(secretKey: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CLERK_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  if (!res.ok) {
    // Clerk's error body names the failing field but never echoes the key.
    throw new Error(`Clerk ${init?.method ?? 'GET'} ${path.split('?')[0]} failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as T;
}

function splitName(name: string | null): { first_name?: string; last_name?: string } {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  return { first_name: parts[0], ...(parts.length > 1 && { last_name: parts.slice(1).join(' ') }) };
}

export async function moveUsersToClerkProduction(
  prisma: PrismaClient,
  secretKey: string,
  { dryRun, onlyUserIds }: { dryRun: boolean; onlyUserIds?: string[] },
): Promise<ClerkMigrationResult> {
  if (!secretKey.startsWith('sk_live_')) {
    throw new Error('Expected a Clerk production secret key (sk_live_…).');
  }

  const result: ClerkMigrationResult = { moved: 0, alreadyMoved: 0, createdInClerk: 0, skipped: [] };
  const users = await prisma.user.findMany({
    ...(onlyUserIds && { where: { id: { in: onlyUserIds } } }),
    select: { id: true, clerkId: true, email: true, name: true },
    orderBy: { createdAt: 'asc' },
  });

  for (const user of users) {
    const email = user.email.trim().toLowerCase();
    if (!email) {
      result.skipped.push({ userId: user.id, reason: 'no email' });
      continue;
    }

    const found = await clerk<ClerkUser[]>(
      secretKey,
      `/users?email_address=${encodeURIComponent(email)}&limit=2`,
    );
    if (found.length > 1) {
      result.skipped.push({ userId: user.id, reason: 'several production users share this email' });
      continue;
    }

    let productionId = found[0]?.id;
    if (productionId === user.clerkId) {
      result.alreadyMoved++;
      continue;
    }

    if (!productionId) {
      if (dryRun) {
        result.createdInClerk++;
        result.moved++;
        continue;
      }
      const created = await clerk<ClerkUser>(secretKey, '/users', {
        method: 'POST',
        body: JSON.stringify({
          email_address: [email],
          skip_password_requirement: true,
          ...splitName(user.name),
        }),
      });
      productionId = created.id;
      result.createdInClerk++;
    }

    // Someone signed in on production before this ran, so the app made a second row for them.
    const clash = await prisma.user.findUnique({ where: { clerkId: productionId }, select: { id: true } });
    if (clash) {
      result.skipped.push({
        userId: user.id,
        reason: `production Clerk user is already linked to Koora user ${clash.id}; resolve by hand`,
      });
      continue;
    }

    if (!dryRun) {
      await prisma.user.update({ where: { id: user.id }, data: { clerkId: productionId } });
    }
    result.moved++;
  }

  return result;
}
