import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { DataSource, PrismaClient } from '@prisma/client';
import { readImportFile } from '@koora/storage';
import type { ConnectorAdapter, ConnectionResult, DetectColumnsResult, SyncResult } from '../types';
import { syncEmployeeRows, type RawRow } from '../lib/employeeSync';
import { flattenRow, toTable, type RestCell } from './restApi';

/**
 * Push API (D1.3): the organisation's own systems send rows to Koora, rather
 * than Koora reading them. Each push holds every row, and replaces the last.
 * The key is shown once and only its hash is kept.
 */
export interface PushApiCredentials {
  /** sha256 of the key, in hex. */
  keyHash: string;
  /** The key's last four characters, so people can tell keys apart. */
  keyHint: string;
  /** Where the latest push's rows are stored. Missing until the first push. */
  fileKey?: string;
  lastPushAt?: string;
  rowsReceived?: number;
}

export class PushApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PushApiError';
  }
}

/** Rows in one push. */
export const MAX_PUSH_ROWS = 50_000;
/** Pushes closer together than this are refused, so a stuck loop cannot flood the queue. */
export const MIN_PUSH_INTERVAL_MS = 10_000;
const KEY_PREFIX = 'kpush_';

export function hashPushKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** A new key, and what is kept of it. */
export function newPushKey(): { key: string; keyHash: string; keyHint: string } {
  const key = KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, keyHash: hashPushKey(key), keyHint: key.slice(-4) };
}

export function pushKeyMatches(key: string, keyHash: string): boolean {
  if (!key.startsWith(KEY_PREFIX) || !/^[0-9a-f]{64}$/.test(keyHash)) return false;
  return timingSafeEqual(Buffer.from(hashPushKey(key), 'hex'), Buffer.from(keyHash, 'hex'));
}

export function pushCredentialsOf(dataSource: Pick<DataSource, 'credentials'>): PushApiCredentials {
  const creds = dataSource.credentials as Partial<PushApiCredentials> | null;
  if (!creds?.keyHash) throw new PushApiError('This push API has no key. Make a new one on the Data sources page.');
  return creds as PushApiCredentials;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The rows of a push: a list of objects, on its own or as `rows`. Nested fields become dot-named columns. */
export function rowsOfPush(body: unknown): Record<string, unknown>[] {
  const list = Array.isArray(body) ? body : isPlainObject(body) ? body.rows : undefined;
  if (!Array.isArray(list)) throw new PushApiError('Send a JSON list of rows, or an object with the list in "rows".');
  if (list.length === 0) throw new PushApiError('The push has no rows. Send every row each time: a push replaces the last one.');
  if (list.length > MAX_PUSH_ROWS) throw new PushApiError(`A push can hold at most ${MAX_PUSH_ROWS.toLocaleString('en-GB')} rows.`);
  const bad = list.findIndex((row) => !isPlainObject(row));
  if (bad >= 0) throw new PushApiError(`Row ${bad + 1} is not an object. Each row is an object of column names and values.`);
  return (list as Record<string, unknown>[]).map((row) => flattenRow(row));
}

/** The rows of the latest push. */
export async function readPushApiRows(dataSource: DataSource, raw: boolean): Promise<{ columns: string[]; rows: Record<string, RestCell>[] }> {
  const { fileKey } = pushCredentialsOf(dataSource);
  if (!fileKey) throw new PushApiError('Nothing has been pushed yet.');
  const rows = JSON.parse((await readImportFile(fileKey)).toString('utf8')) as Record<string, unknown>[];
  return toTable(rows, raw);
}

export const pushApiConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    return { success: true, credentials };
  },

  async testConnection(): Promise<boolean> {
    // Nothing to reach: the rows come to Koora.
    return true;
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    let rows: RawRow[];
    try {
      rows = (await readPushApiRows(dataSource, false)).rows as RawRow[];
    } catch (err) {
      return { rowsSynced: 0, rowsFailed: 0, errors: [`Failed to read the pushed rows: ${err instanceof Error ? err.message : String(err)}`] };
    }
    return syncEmployeeRows(dataSource, prisma, rows, {
      fallbackExternalId: (row) => row.id || row.uuid || undefined,
    });
  },

  async disconnect(): Promise<void> {
    // The key stops working with the source; nothing else to revoke.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    const { columns, rows } = await readPushApiRows(dataSource, false);
    return { columns, sampleRows: rows.slice(0, 20) as DetectColumnsResult['sampleRows'] };
  },
};
