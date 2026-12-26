/**
 * Seals every DataSource.credentials value that is still plain JSON, and
 * re-seals values made with an older key after a key rotation.
 * Safe to run more than once: rows already sealed with the current key are skipped.
 *
 *   Local:      pnpm --filter worker exec tsx --env-file=.env src/scripts/encrypt-credentials.ts [--dry-run]
 *   Production: heroku run -a koora-worker -- node_modules/.bin/tsx src/scripts/encrypt-credentials.ts [--dry-run]
 */
import { prisma } from '@koora/db';
import {
  currentCredentialsKeyVersion,
  decryptCredentials,
  encryptCredentials,
  isEncryptedCredentials,
  needsReencryption,
} from '@koora/connectors';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const version = currentCredentialsKeyVersion();
  const sources = await prisma.dataSource.findMany({
    // A push API source holds only a hash of its key, and its file key must stay readable for deletion.
    where: { kind: { not: 'PUSH_API' } },
    select: { id: true, organisationId: true, kind: true, credentials: true },
  });

  let sealed = 0;
  let resealed = 0;
  let skipped = 0;
  let failed = 0;

  for (const source of sources) {
    if (source.credentials === null || !needsReencryption(source.credentials)) {
      skipped++;
      continue;
    }
    const wasSealed = isEncryptedCredentials(source.credentials);
    try {
      const plain = decryptCredentials<unknown>(source.credentials, source.organisationId);
      const next = encryptCredentials(plain, source.organisationId);
      // Prove the new value opens before writing it.
      decryptCredentials<unknown>(next, source.organisationId);
      if (!dryRun) {
        await prisma.dataSource.update({ where: { id: source.id }, data: { credentials: next } });
      }
      if (wasSealed) resealed++;
      else sealed++;
    } catch (err) {
      failed++;
      console.error(`[encrypt-credentials] ${source.id} (${source.kind}) failed: ${(err as Error).message}`);
    }
  }

  console.log(
    `[encrypt-credentials] key v${version}${dryRun ? ' (dry run, nothing written)' : ''}: ` +
      `${sealed} sealed, ${resealed} re-sealed, ${skipped} already current or empty, ${failed} failed, ` +
      `${sources.length} total`,
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('[encrypt-credentials]', (err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
