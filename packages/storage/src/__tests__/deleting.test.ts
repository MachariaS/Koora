import { beforeAll, describe, expect, it } from 'vitest';
import { deleteImportFile, importFileSize, listImportFiles, saveImportFile } from '../index';

describe('deleting files (F3.9), local driver', () => {
  beforeAll(() => {
    delete process.env.STORAGE_DRIVER;
  });

  it('lists files by prefix and deletes them, ignoring a file already gone', async () => {
    const key = await saveImportFile('retention-test.csv', Buffer.from('a,b\n1,2\n'));
    const listed = await listImportFiles(key);
    expect(listed.map((f) => f.key)).toEqual([key]);
    expect(listed[0].lastModified).toBeInstanceOf(Date);

    await deleteImportFile(key);
    expect(await importFileSize(key)).toBeNull();
    expect(await listImportFiles(key)).toEqual([]);
    await expect(deleteImportFile(key)).resolves.toBeUndefined();
  });

  it('refuses a key that climbs out of the storage folder', async () => {
    await expect(deleteImportFile('../etc/passwd')).rejects.toThrow('Refusing');
  });
});
