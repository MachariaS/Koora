import type { DataSource, PrismaClient } from '@prisma/client';
import type { ConnectorAdapter, ConnectionResult, SyncResult, DetectColumnsResult } from '../types';
import { syncEmployeeRows, type RawRow } from '../lib/employeeSync';
import { decryptCredentials } from '../lib/credentials';

// ── Credentials shape stored in DataSource.credentials ────────────────────────

export interface AirtableCredentials {
  /** Personal Access Token. */
  apiKey: string;
  baseId: string;
  tableIdOrName: string;
}

// ── Airtable API types ──────────────────────────────────────────────────────

export interface AirtableBase {
  id: string;
  name: string;
}

export interface AirtableTable {
  id: string;
  name: string;
}

interface AirtableRecord {
  id: string;
  fields: Record<string, unknown>;
}

interface AirtableListResponse {
  records: AirtableRecord[];
  offset?: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE_URL = 'https://api.airtable.com/v0';
const PAGE_SIZE = 100;
const RATE_DELAY_MS = 220; // ~4.5 req/sec, under Airtable's 5 req/sec per-base limit

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeader(apiKey: string): string {
  return `Bearer ${apiKey}`;
}

function tableUrl(creds: AirtableCredentials): string {
  return `${BASE_URL}/${creds.baseId}/${encodeURIComponent(creds.tableIdOrName)}`;
}

// Airtable cell values are typed (string | number | boolean | array | object).
// Flatten every field to a string for the shared field-mapping pipeline.
function cellToString(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(cellToString).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.filename === 'string') return obj.filename; // attachment
    if (typeof obj.name === 'string') return obj.name; // collaborator / linked record
    return JSON.stringify(value);
  }
  return String(value);
}

function recordToRow(record: AirtableRecord): RawRow {
  const row: RawRow = {};
  for (const [key, value] of Object.entries(record.fields)) {
    row[key] = cellToString(value);
  }
  return row;
}

async function fetchAllRecords(creds: AirtableCredentials): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;

  do {
    const url = new URL(tableUrl(creds));
    url.searchParams.set('pageSize', String(PAGE_SIZE));
    if (offset) url.searchParams.set('offset', offset);

    const res = await fetch(url, { headers: { Authorization: authHeader(creds.apiKey) } });
    if (!res.ok) {
      throw new Error(`Airtable API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as AirtableListResponse;
    records.push(...data.records);
    offset = data.offset;

    if (offset) await delay(RATE_DELAY_MS);
  } while (offset);

  return records;
}

// ── Connector implementation ──────────────────────────────────────────────────

export const airtableConnector: ConnectorAdapter = {
  async connect(credentials: unknown): Promise<ConnectionResult> {
    const creds = credentials as AirtableCredentials;
    const ok = await airtableConnector.testConnection(creds);
    if (!ok) {
      return { success: false, error: 'Invalid personal access token, base ID, or table.' };
    }
    return { success: true, credentials: creds };
  },

  async testConnection(credentials: unknown): Promise<boolean> {
    const creds = credentials as AirtableCredentials;
    try {
      const url = new URL(tableUrl(creds));
      url.searchParams.set('pageSize', '1');
      const res = await fetch(url, { headers: { Authorization: authHeader(creds.apiKey) } });
      return res.ok;
    } catch {
      return false;
    }
  },

  async sync(dataSource: DataSource, prisma: PrismaClient): Promise<SyncResult> {
    const creds = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);

    let records: AirtableRecord[];
    try {
      records = await fetchAllRecords(creds);
    } catch (err) {
      return {
        rowsSynced: 0,
        rowsFailed: 0,
        errors: [`Failed to fetch records: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const rows = records.map(recordToRow);

    return syncEmployeeRows(dataSource, prisma, rows, {
      // Airtable record IDs are stable and globally unique within a base —
      // use them as a default external ID so re-syncs upsert instead of duplicating.
      fallbackExternalId: (_row, i) => records[i]?.id,
      formatRowLabel: (i) => records[i]?.id ?? `Row ${i + 1}`,
    });
  },

  async disconnect(_dataSource: DataSource): Promise<void> {
    // Airtable PATs are managed entirely from the user's Airtable account —
    // nothing to revoke on our side beyond deleting the DataSource record.
  },

  async detectColumns(dataSource: DataSource): Promise<DetectColumnsResult> {
    const creds = decryptCredentials<AirtableCredentials>(dataSource.credentials, dataSource.organisationId);
    const url = new URL(tableUrl(creds));
    url.searchParams.set('pageSize', '20');

    const res = await fetch(url, { headers: { Authorization: authHeader(creds.apiKey) } });
    if (!res.ok) {
      throw new Error(`Airtable API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as AirtableListResponse;

    // Records are sparse — union field names across the sample to find all columns.
    const columns: string[] = [];
    const seen = new Set<string>();
    for (const record of data.records) {
      for (const key of Object.keys(record.fields)) {
        if (!seen.has(key)) {
          seen.add(key);
          columns.push(key);
        }
      }
    }

    const sampleRows = data.records.slice(0, 3).map(recordToRow);
    return { columns, sampleRows };
  },
};

// ── Metadata helpers: used by the connect wizard to list bases/tables ─────────

export async function listAirtableBases(apiKey: string): Promise<AirtableBase[]> {
  const bases: AirtableBase[] = [];
  let offset: string | undefined;

  do {
    const url = new URL(`${BASE_URL}/meta/bases`);
    if (offset) url.searchParams.set('offset', offset);

    const res = await fetch(url, { headers: { Authorization: authHeader(apiKey) } });
    if (!res.ok) {
      throw new Error(`Airtable API error ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as { bases: AirtableBase[]; offset?: string };
    bases.push(...data.bases.map(({ id, name }) => ({ id, name })));
    offset = data.offset;
  } while (offset);

  return bases;
}

export async function listAirtableTables(apiKey: string, baseId: string): Promise<AirtableTable[]> {
  const res = await fetch(`${BASE_URL}/meta/bases/${baseId}/tables`, {
    headers: { Authorization: authHeader(apiKey) },
  });
  if (!res.ok) {
    throw new Error(`Airtable API error ${res.status}: ${await res.text()}`);
  }
  const data = (await res.json()) as { tables: Array<{ id: string; name: string }> };
  return data.tables.map(({ id, name }) => ({ id, name }));
}
