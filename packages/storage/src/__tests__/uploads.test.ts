import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_IMPORT_BYTES,
  MAX_XLSX_BYTES,
  createUploadUrl,
  directUploadsAvailable,
  isOrganisationUploadKey,
  maxImportBytes,
} from '../index';

describe('direct uploads (F3.8)', () => {
  beforeAll(() => {
    process.env.STORAGE_DRIVER = 's3';
    process.env.S3_BUCKET_NAME = 'koora-test';
    process.env.S3_ENDPOINT = 'https://account.r2.example.com';
    process.env.AWS_REGION = 'auto';
    process.env.AWS_ACCESS_KEY_ID = 'test-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';
  });

  it('signs a PUT under the organisation prefix, bound to the size and type, for 15 minutes', async () => {
    expect(directUploadsAvailable()).toBe(true);
    const { key, url, expiresInSeconds } = await createUploadUrl('org_1', 'Team list (2026).csv', 1234, 'text/csv');

    expect(key).toMatch(/^uploads\/org_1\/\d+-[0-9a-f-]+-Team_list__2026_\.csv$/);
    const u = new URL(url);
    expect(u.origin).toBe('https://account.r2.example.com');
    expect(u.pathname).toBe(`/koora-test/${key}`);
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(u.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host']),
    );
    expect(expiresInSeconds).toBe(900);
  });

  it('accepts only keys issued to the organisation', () => {
    expect(isOrganisationUploadKey('org_1', 'uploads/org_1/1-abc-team.csv')).toBe(true);
    expect(isOrganisationUploadKey('org_1', 'uploads/org_2/1-abc-team.csv')).toBe(false);
    expect(isOrganisationUploadKey('org_1', 'uploads/org_10/1-abc-team.csv')).toBe(false);
    expect(isOrganisationUploadKey('org_1', 'uploads/org_1/../org_2/team.csv')).toBe(false);
    expect(isOrganisationUploadKey('org_1', '1700000000-abc-team.csv')).toBe(false);
  });

  it('limits CSV to 50 MB and Excel to 10 MB', () => {
    expect(maxImportBytes('team.csv')).toBe(MAX_IMPORT_BYTES);
    expect(maxImportBytes('Team.XLSX')).toBe(MAX_XLSX_BYTES);
    expect(MAX_IMPORT_BYTES).toBe(50 * 1024 * 1024);
    expect(MAX_XLSX_BYTES).toBe(10 * 1024 * 1024);
  });
});
