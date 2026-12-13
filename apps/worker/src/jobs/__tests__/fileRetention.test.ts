import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, rm, utimes, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { prisma } from '@koora/db';
import { createTestOrg, deleteTestOrg, hasTestDatabase } from '@koora/db/src/testing';
import { importFileSize, saveImportFile } from '@koora/storage';
import { fileRetentionProcessor } from '../fileRetention';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

describe.skipIf(!hasTestDatabase)('fileRetention (F3.9)', () => {
  let organisationId: string;
  let dataSourceId: string;
  const keys: Record<string, string> = {};
  const runIds: Record<string, string> = {};

  async function run(name: string, fileKey: string, createdAt: Date) {
    runIds[name] = (
      await prisma.importRun.create({
        data: { dataSourceId, status: 'COMPLETE', createdAt, metadata: { fileName: 'team.csv', fileKey } },
      })
    ).id;
  }

  async function strayUpload(name: string, ageHours: number): Promise<string> {
    const key = `uploads/${organisationId}/${name}`;
    const path = join('/tmp/koora-imports', key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'a,b\n');
    const at = new Date(now.getTime() - ageHours * 60 * 60 * 1000);
    await utimes(path, at, at);
    return key;
  }

  beforeAll(async () => {
    delete process.env.STORAGE_DRIVER;
    organisationId = (await createTestOrg(prisma, 'Retention')).id;
    dataSourceId = (await prisma.dataSource.create({ data: { organisationId, name: 'team.csv', kind: 'CSV' } })).id;

    keys.old = await saveImportFile('old.csv', Buffer.from('a\n1\n'));
    keys.remapped = await saveImportFile('remapped.csv', Buffer.from('a\n1\n'));
    keys.recent = await saveImportFile('recent.csv', Buffer.from('a\n1\n'));
    await run('old', keys.old, daysAgo(31));
    // Imported long ago, but its mapping was edited last week (F3.5): kept.
    await run('remappedFirst', keys.remapped, daysAgo(60));
    await run('remappedAgain', keys.remapped, daysAgo(7));
    await run('recent', keys.recent, daysAgo(2));

    keys.abandoned = await strayUpload('abandoned.csv', 25);
    keys.uploading = await strayUpload('uploading.csv', 1);
    keys.claimed = await strayUpload('claimed.csv', 48);
    await run('claimed', keys.claimed, daysAgo(1));
  });

  afterAll(async () => {
    await deleteTestOrg(prisma, organisationId);
    await rm(join('/tmp/koora-imports/uploads', organisationId), { recursive: true, force: true });
  });

  it('deletes files no import has read for 30 days and marks their runs', async () => {
    const result = await fileRetentionProcessor(null, now);

    expect(result.expired).toEqual([keys.old]);
    expect(result.abandoned).toContain(keys.abandoned);
    expect(await importFileSize(keys.old)).toBeNull();
    const old = await prisma.importRun.findUniqueOrThrow({ where: { id: runIds.old } });
    expect((old.metadata as Record<string, unknown>).fileDeletedAt).toBe(now.toISOString());
    expect((old.metadata as Record<string, unknown>).fileName).toBe('team.csv');

    expect(await importFileSize(keys.remapped)).not.toBeNull();
    expect(await importFileSize(keys.recent)).not.toBeNull();
  });

  it('deletes direct uploads no import points to after a day', async () => {
    const result = await fileRetentionProcessor(null, now);
    expect(result.abandoned).toEqual([]); // already deleted on the first run
    expect(await importFileSize(keys.abandoned)).toBeNull();
    expect(await importFileSize(keys.uploading)).not.toBeNull();
    expect(await importFileSize(keys.claimed)).not.toBeNull();
  });

  it('does nothing more for a file already deleted', async () => {
    const result = await fileRetentionProcessor(null, now);
    expect(result.expired).toEqual([]);
  });
});
