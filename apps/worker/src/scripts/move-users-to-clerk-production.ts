/**
 * Points every Koora user at the matching user in the Clerk production instance, creating that
 * user in Clerk when needed. Run once, just before Vercel switches to the production Clerk keys.
 * See "Moving to the Clerk production instance" in docs/deployment.md.
 *
 *   CLERK_PRODUCTION_SECRET_KEY must hold the production instance's sk_live_ key.
 *   node_modules/.bin/tsx src/scripts/move-users-to-clerk-production.ts [--dry-run]
 */
import { prisma } from '@koora/db';
import { moveUsersToClerkProduction } from '../lib/clerkMigration.js';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const secretKey = process.env.CLERK_PRODUCTION_SECRET_KEY ?? '';
  const result = await moveUsersToClerkProduction(prisma, secretKey, { dryRun });

  console.log(dryRun ? 'Dry run: nothing changed.' : 'Done.');
  console.log(`  moved to production:       ${result.moved}`);
  console.log(`  created in Clerk:          ${result.createdInClerk}`);
  console.log(`  already on production:     ${result.alreadyMoved}`);
  console.log(`  skipped:                   ${result.skipped.length}`);
  for (const s of result.skipped) console.log(`    user ${s.userId}: ${s.reason}`);
  if (result.skipped.length > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
